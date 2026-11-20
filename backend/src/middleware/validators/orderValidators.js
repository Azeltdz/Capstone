const { body, param, validationResult, query } = require('express-validator');
const { isIsoDate } = require('../../utils/dates');

const validate = (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });
  next();
};

const MAX_ID = 2147483647;
const MAX_CASH = 9999999.99;
const SAFE_TEXT = /^[^\u0000-\u001F\u007F<>]*$/;
const ID_TEXT = /^[A-Za-z0-9][A-Za-z0-9\-/ ]*$/;
const GCASH_REF = /^[0-9]{13}$/;
const stripRef = (v) => (typeof v === 'string' ? v.replace(/[\s-]/g, '') : v);
const PROOF_METHODS = ['reference', 'photo'];
const usesReference = (req) => (req.body.proof_method ?? 'reference') === 'reference';

const isPesoAmount = (v) =>
  typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= MAX_CASH &&
  Math.abs(v * 100 - Math.round(v * 100)) < 1e-6;

const listOrdersRules = [
  query('date').optional().custom((v) => isIsoDate(v)).withMessage('date must be a real date like 2026-10-02'),
  query('branch_id').optional().isInt({ min: 1, max: MAX_ID }).withMessage('Invalid branch_id'),
  query('order_type').optional().isIn(['dine-in', 'take-out', 'delivery']).withMessage('order_type is invalid'),
  query('payment_status').optional().isIn(['paid', 'unpaid']).withMessage('payment_status is invalid'),
  query('search').optional().isString().isLength({ max: 100 }).withMessage('search must be under 100 characters'),
  query('payment_method').optional().isIn(['cash', 'gcash']).withMessage('payment_method is invalid'),
  query('page').optional().isInt({ min: 1, max: 100000 }).withMessage('page is invalid'),
  query('page_size').optional().isInt({ min: 1, max: 100 }).withMessage('page_size must be 1 to 100'),
  validate,
];

const orderIdRule = [param('id').isInt({ min: 1, max: MAX_ID }).withMessage('Invalid order'), validate];

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PH_PHONE = /^(09|\+?639)\d{9}$/;
const DELIVERY_PROVINCES = ['Batangas', 'Cavite', 'Laguna', 'Quezon', 'Rizal', 'Metro Manila (NCR)'];
const plainText = (v, max) => typeof v === 'string' && v.trim().length > 0 && v.length <= max && SAFE_TEXT.test(v);

function checkDelivery(d, { req }) {
  if (req.body.order_type !== 'delivery') {
    if (d !== undefined && d !== null) throw new Error('delivery is only for delivery orders');
    return true;
  }
  if (!d || typeof d !== 'object') throw new Error('Delivery details are required');
  if (!['delivery', 'pickup'].includes(d.fulfilment)) throw new Error('Choose delivery or pickup');
  // The customer name is optional. The customer_name rule above checks it when it is given.
  if (!PH_PHONE.test(String(d.phone ?? '').replace(/[\s-]/g, ''))) throw new Error('Enter a valid Philippine mobile number');
  if (d.email) {
    if (typeof d.email !== 'string' || d.email.length > 120 || !EMAIL.test(d.email)) throw new Error('Enter a valid email address');
  }
  if (d.fulfilment === 'delivery') {
    if (!DELIVERY_PROVINCES.includes(d.province)) throw new Error('Choose a province from the list');
    if (!plainText(d.city_municipality, 100)) throw new Error('Choose a city or municipality');
    if (!plainText(d.barangay, 120)) throw new Error('Choose a barangay');
    if (!plainText(d.street, 120)) throw new Error('Enter the house no., street or building');
    if (!/^\d{4}$/.test(String(d.zip_code ?? ''))) throw new Error('Zip code must be 4 digits');
    const fee = d.delivery_fee;
    if (typeof fee !== 'number' || !Number.isFinite(fee) || fee < 0 || fee > 99999.99 ||
        Math.abs(fee * 100 - Math.round(fee * 100)) > 1e-6) {
      throw new Error('Delivery fee must be a peso amount from 0 to 99,999.99');
    }
  } else if (d.delivery_fee) {
    throw new Error('Pickup orders have no delivery fee');
  }
  const when = Date.parse(d.requested_at);
  if (!Number.isFinite(when)) throw new Error('Choose a delivery or pickup time');
  if (when < Date.now() - 5 * 60 * 1000) throw new Error("The time can't be in the past");
  if (when > Date.now() + 30 * 24 * 60 * 60 * 1000) throw new Error('The time must be within the next 30 days');
  return true;
}

const placeOrderRules = [
  body('order_type').isIn(['dine-in', 'take-out', 'delivery']).withMessage('Invalid order_type'),
  // Optional so older clients and tests that only send payment_method still work (default: paid).
  body('payment_status').optional().isIn(['paid', 'unpaid']).withMessage('payment_status must be paid or unpaid'),
  body('payment_method').custom((value, { req }) => {
    if (req.body.payment_status === 'unpaid') {
      if (value) throw new Error('payment_method must be empty for an unpaid order');
      return true;
    }
    if (!['cash', 'gcash'].includes(value)) throw new Error('payment_method must be cash or gcash');
    return true;
  }),
  // Cash handed over. Only for cash payments. The server checks it against the real total.
  body('amount_tendered').custom((value, { req }) => {
    if (value === undefined || value === null) return true;
    if (req.body.payment_status === 'unpaid') throw new Error('amount_tendered must be empty for an unpaid order');
    if (req.body.payment_method !== 'cash') throw new Error('amount_tendered is only for cash payments');
    if (!isPesoAmount(value)) throw new Error('amount_tendered must be a peso amount up to 9,999,999.99 with at most 2 decimals');
    return true;
  }),
  // How a GCash payment is recorded: by reference number (default) or by a photo
  body('proof_method').optional().isIn(PROOF_METHODS).withMessage('proof_method must be reference or photo'),
  body('payment_reference')
    .customSanitizer(stripRef)
    .custom((value, { req }) => {
      const gcashPaid = req.body.payment_status !== 'unpaid' && req.body.payment_method === 'gcash';
      const has = value !== undefined && value !== null && value !== '';
      if (gcashPaid && usesReference(req)) {
        if (typeof value !== 'string' || !GCASH_REF.test(value)) throw new Error('GCash reference number must be exactly 13 digits');
        return true;
      }
      if (has) throw new Error(gcashPaid ? 'Remove the reference number when recording by photo' : 'payment_reference is only for GCash payments');
      return true;
    }),
  // Customer name is optional everywhere.
  body('customer_name').optional({ values: 'falsy' }).isString().withMessage('customer_name must be text')
    .bail().trim().isLength({ max: 100 }).withMessage('customer_name must be 100 characters or fewer')
    .matches(SAFE_TEXT).withMessage('customer_name contains characters that are not allowed'),
  body('guest_count').optional({ nullable: true }).isInt({ min: 1, max: 50 }).withMessage('guest_count must be between 1 and 50'),
  body('branch_id').optional({ nullable: true }).isInt({ min: 1, max: MAX_ID }).withMessage('Invalid branch_id'),
  body('items').isArray({ min: 1, max: 50 }).withMessage('items must be an array of 1 to 50 lines'),
  body('items.*.item_id').isInt({ min: 1, max: MAX_ID }).withMessage('Each item needs a valid item_id'),
  body('items.*.quantity').isInt({ min: 1, max: 99 }).withMessage('Each item needs a quantity from 1 to 99'),
  body('items.*.note').optional({ values: 'falsy' }).isString().withMessage('An item note must be text')
    .bail().trim().isLength({ max: 120 }).withMessage('An item note must be 120 characters or fewer')
    .matches(SAFE_TEXT).withMessage('An item note contains characters that are not allowed'),
  body('items.*.pwd').optional().isBoolean({ strict: true }).withMessage('pwd must be true or false'),
  body('table_id').optional({ nullable: true }).isInt({ min: 1, max: MAX_ID }).withMessage('Invalid table_id'),
  body('table_id').custom((value, { req }) => {
    if (req.body.order_type === 'dine-in' && !value) throw new Error('table_id is required for dine-in orders');
    if (req.body.order_type !== 'dine-in' && value) throw new Error('table_id is only for dine-in orders');
    return true;
  }),
  body('join_table').optional().isBoolean({ strict: true }).withMessage('join_table must be true or false'),
  body('containers').optional({ nullable: true }).isArray({ max: 3 }).withMessage('containers must be a list'),
  body('containers.*.code').isIn(['RE750', 'RE500', 'RE1600']).withMessage('Unknown container size'),
  body('containers.*.quantity').isInt({ min: 1, max: 99 }).withMessage('Container quantity must be 1 to 99'),
  body('containers').custom((list) => {
    const codes = (list ?? []).map((c) => c.code);
    if (new Set(codes).size !== codes.length) throw new Error('Each container size can only appear once');
    return true;
  }),
  body('delivery').custom(checkDelivery),
  // PWD details are optional. If given they must look sane.
  body('pwd').optional({ nullable: true }).isObject().withMessage('pwd must be an object'),
  body('pwd.name').optional({ values: 'falsy' }).isString().withMessage('PWD name must be text')
    .bail().trim().isLength({ max: 100 }).withMessage('PWD name must be 100 characters or fewer')
    .matches(SAFE_TEXT).withMessage('PWD name contains characters that are not allowed'),
  body('pwd.id_number').optional({ values: 'falsy' }).isString().withMessage('PWD ID number must be text')
    .bail().trim().isLength({ max: 50 }).withMessage('PWD ID number must be 50 characters or fewer')
    .matches(ID_TEXT).withMessage('PWD ID number may only contain letters, numbers, dashes, slashes and spaces'),
  validate,
];

const settlePaymentRules = [
  param('id').isInt({ min: 1, max: MAX_ID }).withMessage('Invalid order'),
  body('payment_method').isIn(['cash', 'gcash']).withMessage('payment_method must be cash or gcash'),
  body('amount_tendered').custom((value, { req }) => {
    if (value === undefined || value === null) return true;
    if (req.body.payment_method !== 'cash') throw new Error('amount_tendered is only for cash payments');
    if (!isPesoAmount(value)) throw new Error('amount_tendered must be a peso amount up to 9,999,999.99 with at most 2 decimals');
    return true;
  }),
  body('proof_method').optional().isIn(PROOF_METHODS).withMessage('proof_method must be reference or photo'),
  body('payment_reference')
    .customSanitizer(stripRef)
    .custom((value, { req }) => {
      const has = value !== undefined && value !== null && value !== '';
      if (req.body.payment_method === 'gcash' && usesReference(req)) {
        if (typeof value !== 'string' || !GCASH_REF.test(value)) throw new Error('GCash reference number must be exactly 13 digits');
        return true;
      }
      if (has) throw new Error(req.body.payment_method === 'gcash' ? 'Remove the reference number when recording by photo' : 'payment_reference is only for GCash payments');
      return true;
    }),
  validate,
];

const orderStatusRules = [
  param('id').isInt({ min: 1, max: MAX_ID }).withMessage('Invalid order'),
  body('order_status').isIn(['completed']).withMessage('order_status must be completed'),
  validate,
];

const voidOrderRules = [
  param('id').isInt({ min: 1, max: MAX_ID }).withMessage('Invalid order'),
  body('reason').isString().withMessage('A reason is required').bail().trim()
    .isLength({ min: 3, max: 200 }).withMessage('Reason must be 3 to 200 characters')
    .matches(SAFE_TEXT).withMessage('Reason contains characters that are not allowed'),
  validate,
];
const transferRules = [
  param('id').isInt({ min: 1, max: MAX_ID }).withMessage('Invalid order'),
  body('to_table_id').isInt({ min: 1, max: MAX_ID }).withMessage('Choose a table'),
  validate,
];
const combineRules = [
  body('main_id').isInt({ min: 1, max: MAX_ID }).withMessage('Invalid order'),
  body('other_ids').isArray({ min: 1, max: 9 }).withMessage('Choose 1 to 9 orders to combine'),
  body('other_ids.*').isInt({ min: 1, max: MAX_ID }).withMessage('Invalid order'),
  validate,
];

module.exports = {
  placeOrderRules, orderIdRule, listOrdersRules, settlePaymentRules, orderStatusRules,
  voidOrderRules, transferRules, combineRules,
};