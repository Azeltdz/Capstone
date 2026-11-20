const { body, query, validationResult } = require('express-validator');
const { manilaToday, isIsoDate } = require('../../utils/dates');

const validate = (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });
  next();
};
const SAFE_TEXT = /^[^\u0000-\u001F\u007F<>]*$/;

const createExpenseRules = [
  body('branch_id').optional({ nullable: true }).isInt({ min: 1, max: 2147483647 }).withMessage('Invalid branch_id'),
  body('description').isString().withMessage('Enter what the expense was for').bail().trim()
    .isLength({ min: 2, max: 120 }).withMessage('Description must be 2 to 120 characters')
    .matches(SAFE_TEXT).withMessage('Description contains characters that are not allowed'),
  body('category').isIn(['supplies', 'packaging', 'utilities', 'maintenance', 'other']).withMessage('Choose a category'),
  body('amount').custom((v) => {
    if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0 || v > 9999999.99 ||
        Math.abs(v * 100 - Math.round(v * 100)) > 1e-6) {
      throw new Error('Amount must be a peso amount above 0 with at most 2 decimals');
    }
    return true;
  }),
  body('expense_date').optional({ values: 'falsy' }).matches(/^\d{4}-\d{2}-\d{2}$/).withMessage('Date must look like 2026-11-06')
    .bail().custom((v) => isIsoDate(v)).withMessage('That date does not exist')
    .bail().custom((v) => { if (v > manilaToday()) throw new Error("The date can't be in the future"); return true; }),
  body('notes').optional({ values: 'falsy' }).isString().bail().trim()
    .isLength({ max: 250 }).withMessage('Notes must be 250 characters or fewer')
    .matches(SAFE_TEXT).withMessage('Notes contain characters that are not allowed'),
  validate,
];

const listExpenseRules = [
  query('date').optional().matches(/^\d{4}-\d{2}-\d{2}$/).withMessage('date must look like 2026-11-06')
    .bail().custom((v) => isIsoDate(v)).withMessage('That date does not exist'),
  query('branch_id').optional().isInt({ min: 1, max: 2147483647 }).withMessage('Invalid branch_id'),
  validate,
];

module.exports = { createExpenseRules, listExpenseRules };