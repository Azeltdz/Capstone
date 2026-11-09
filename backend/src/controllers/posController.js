const {
  createOrderWithItems, getOrdersFiltered, getOrderById, settleOrder, completeOrder,
  voidOrder: voidOrderDb, transferOrder: transferOrderDb, combineOrders: combineOrdersDb, setProofPath,
} = require('../models/orderModel');
const { getBranchById } = require('../models/branchModel');
const { DEFAULT_RECEIPT } = require('../constants/receiptDefaults');
const { saveProof, removeProof, signedProofUrl } = require('../services/proofStorage');

const num = (v) => (v === null || v === undefined ? null : Number(v));

// POST /api/orders
async function placeOrder(req, res, next) {
  try {
    const {
      table_id, order_type, payment_method, payment_status, items, customer_name, guest_count, pwd, 
      amount_tendered, payment_reference, delivery, proof_method, containers, join_table,
    } = req.body;

    const branch_id = req.user.role === 'cashier' ? req.user.branch_id : req.body.branch_id;
    if (!branch_id) return res.status(400).json({ message: 'branch_id is required' });

    if (req.user.role !== 'cashier' && !(await getBranchById(branch_id))) {
      return res.status(404).json({ message: 'Branch not found' });
    }

    const order = await createOrderWithItems({
      branch_id, cashier_id: req.user.user_id, table_id, order_type, payment_method,
      payment_status: payment_status || 'paid',
      customer_name, guest_count, items, pwd, amount_tendered, payment_reference, delivery, proof_method, containers, join_table,
    });

    res.status(201).json({ message: 'Order placed', order });
  } catch (err) {
    next(err);
  }
}
// GET /api/orders
async function listOrders(req, res, next) {
  try {
    const { order_type, payment_status, payment_method, date, search } = req.query;
    const page = req.query.page ? Number(req.query.page) : undefined;
    const page_size = req.query.page_size ? Number(req.query.page_size) : undefined;
    const branch_id = req.user.role === "cashier" ? req.user.branch_id : req.query.branch_id;

    res.json(await getOrdersFiltered({ branch_id, order_type, payment_status, payment_method, date, search, page, page_size }));
  } catch (err) {
    next(err);
  }
}
// GET /api/orders/:id
async function getOrder(req, res, next) {
  try {
    const order = await getOrderById(req.params.id);
    if (!order) return res.status(404).json({ message: 'Order not found' });

    if (req.user.role === 'cashier' && order.branch_id !== req.user.branch_id) {
      return res.status(403).json({ message: 'Forbidden' });
    }

    res.json(order);
  } catch (err) {
    next(err);
  }
}
// PATCH /api/orders/:id/payment   { payment_method }
async function settlePayment(req, res, next) {
  try {
    const branch_id = req.user.role === 'cashier' ? req.user.branch_id : null;
    const order = await settleOrder({
      id: Number(req.params.id), payment_method: req.body.payment_method,
      amount_tendered: req.body.amount_tendered, branch_id,
      payment_reference: req.body.payment_reference,
      proof_method: req.body.proof_method,
    });
    res.json({ message: 'Payment recorded', order });
  } catch (err) {
    next(err);
  }
}
// PATCH /api/orders/:id/status   { order_status: "completed" }
async function updateOrderStatus(req, res, next) {
  try {
    const branch_id = req.user.role === 'cashier' ? req.user.branch_id : null;
    const order = await completeOrder({ id: Number(req.params.id), branch_id });
    res.json({ message: 'Order updated', order });
  } catch (err) {
    next(err);
  }
}
// GET /api/orders/:id/receipt  (cashier of that branch, or owner)
async function getReceipt(req, res, next) {
  try {
    const order = await getOrderById(req.params.id);
    if (!order) return res.status(404).json({ message: 'Order not found' });

    if (req.user.role === 'cashier' && order.branch_id !== req.user.branch_id) {
      return res.status(403).json({ message: 'Forbidden' });
    }

    res.json({
      order_number: order.transaction_id,
      business_name: order.receipt_business_name || DEFAULT_RECEIPT.business_name,
      footer_message: order.receipt_footer_message ?? DEFAULT_RECEIPT.footer_message,
      branch: order.branch_name,
      cashier: order.cashier_name,
      order_type: order.order_type,
      table_number: order.table_number,
      customer_name: order.customer_name,
      guest_count: order.guest_count,
      payment_method: order.payment_method,
      payment_status: order.payment_status,
      transaction_at: order.transaction_at,
      items: [
        ...order.items.map((i) => ({
          item_id: i.item_id, item_name: i.item_name, quantity: i.quantity,
          unit_price: Number(i.unit_price), subtotal: Number(i.subtotal), note: i.note ?? null,
        })),
        ...(Number(order.delivery_fee) > 0 ? [{
          item_id: 'delivery-fee', item_name: 'Delivery fee', quantity: 1,
          unit_price: Number(order.delivery_fee), subtotal: Number(order.delivery_fee), note: null,
        }] : []),
        ...(order.containers ?? []).map((c) => ({
          item_id: `container-${c.size_code}`, item_name: `Container ${c.label}`, quantity: c.quantity,
          unit_price: Number(c.unit_price), subtotal: Math.round(Number(c.unit_price) * c.quantity * 100) / 100, note: null,
        })),
      ],
      subtotal_amount: num(order.subtotal_amount),
      vatable_sales: num(order.vatable_sales),
      vat_amount: num(order.vat_amount),
      vat_exempt_sales: num(order.vat_exempt_sales),
      pwd_discount: Number(order.pwd_discount ?? 0),
      pwd_name: order.pwd_name ?? null,
      pwd_id_number: order.pwd_id_number ?? null,
      amount_tendered: num(order.amount_tendered),
      payment_reference: order.payment_reference ?? null,
      change_amount: order.amount_tendered == null ? null : Math.round((Number(order.amount_tendered) - Number(order.total_amount)) * 100) / 100,
      total_amount: Number(order.total_amount),
    });
  } catch (err) {
    next(err);
  }
}

const scope = (req) => (req.user.role === 'cashier' ? req.user.branch_id : null);

async function voidOrder(req, res, next) {
  try {
    const order = await voidOrderDb({ id: Number(req.params.id), reason: req.body.reason, user_id: req.user.user_id, branch_id: scope(req) });
    res.json({ message: 'Order voided', order });
  } catch (err) { console.error(err); next(err); }
}
async function transferOrder(req, res, next) {
  try {
    const order = await transferOrderDb({ id: Number(req.params.id), to_table_id: Number(req.body.to_table_id), branch_id: scope(req) });
    res.json({ message: 'Order transferred', order });
  } catch (err) { console.error(err); next(err); }
}
async function combineOrders(req, res, next) {
  try {
    const order = await combineOrdersDb({ main_id: req.body.main_id, other_ids: req.body.other_ids, user_id: req.user.user_id, branch_id: scope(req) });
    res.json({ message: 'Orders combined', order });
  } catch (err) { console.error(err); next(err); }
}

async function uploadProof(req, res, next) {
  try {
    if (!req.file) return res.status(400).json({ message: 'Choose a photo first' });
    const order = await getOrderById(Number(req.params.id));
    if (!order || (req.user.role === 'cashier' && order.branch_id !== req.user.branch_id)) {
      return res.status(404).json({ message: 'Order not found' });
    }
    if (order.payment_status !== 'paid' || order.payment_method !== 'gcash') {
      return res.status(400).json({ message: 'A receipt photo can only be added to a paid GCash order' });
    }
    const path = await saveProof({ branch_id: order.branch_id, order_id: order.transaction_id, buffer: req.file.buffer });
    const old = await setProofPath({ id: order.transaction_id, path });
    await removeProof(old);
    res.json({ message: 'Receipt photo saved' });
  } catch (err) { next(err); }
}

async function getProof(req, res, next) {
  try {
    const order = await getOrderById(Number(req.params.id));
    if (!order || (req.user.role === 'cashier' && order.branch_id !== req.user.branch_id)) {
      return res.status(404).json({ message: 'Order not found' });
    }
    if (!order.payment_proof_path) return res.status(404).json({ message: 'No receipt photo for this order' });
    res.json({ url: await signedProofUrl(order.payment_proof_path) });
  } catch (err) { next(err); }
}

module.exports = { 
  placeOrder, listOrders, getOrder, getReceipt, settlePayment, updateOrderStatus, 
  voidOrder, transferOrder, combineOrders, uploadProof, getProof,
};