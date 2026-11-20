const { query, validationResult } = require('express-validator');
const { manilaToday, isIsoDate, daysBetween } = require('../../utils/dates');

const MAX_RANGE_DAYS = 732;

const validate = (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });
  next();
};

// period=custom needs a real from/to pair: from <= to <= today, and no longer than MAX_RANGE_DAYS.
function validateCustomRange(req, res, next) {
  if (req.query.period !== 'custom') return next();
  const { from, to } = req.query;
  const fail = (msg) => res.status(400).json({ message: msg, errors: [{ msg, path: 'period' }] });

  if (!isIsoDate(from) || !isIsoDate(to)) return fail('A custom range needs a valid from and to date (YYYY-MM-DD)');
  if (from > to) return fail('The start date must be on or before the end date');
  if (to > manilaToday()) return fail('The end date cannot be in the future');
  if (daysBetween(from, to) > MAX_RANGE_DAYS) return fail(`The date range cannot be longer than ${MAX_RANGE_DAYS} days`);
  next();
}

const transactionQueryRules = [
  query('period').optional()
  .isIn(['today', '7d', '30d', '3m', '6m', '12m', '24m', 'custom'])
  .withMessage('Period must be today, 7d, 30d, 3m, 6m, 12m, 24m or Custom'),
  query('branchId').optional().isInt({ min: 1, max: 2147483647 }).withMessage('branchId must be a positive whole number'),
  query('orderType').optional().isIn(['dine-in', 'take-out', 'delivery']).withMessage('orderType is invalid'),
  query('search').optional().isString().isLength({ max: 100 }).withMessage('search must be under 100 characters'),
  query('sort').optional().isIn(['time', 'total']).withMessage('sort must be time or total'),
  query('dir').optional().isIn(['asc', 'desc']).withMessage('dir must be asc or desc'),
  query('page').optional().isInt({ min: 1, max: 100000 }).withMessage('page must be 1 or more'),
  query('pageSize').optional().isInt({ min: 1, max: 100 }).withMessage('pageSize must be between 1 and 100'),
  validate,
  validateCustomRange,
];

module.exports = { transactionQueryRules };