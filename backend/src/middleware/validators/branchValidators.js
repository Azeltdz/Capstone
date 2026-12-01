const { body, param, validationResult } = require('express-validator');

const validate = (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array() });
  }
  next();
};

const TIME = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;

const MAX_SHIFT_MINUTES = 20 * 60;
const minutes = (t) => {
  const [h, m] = String(t).split(':').map(Number);
  return h * 60 + m;
};

// Both times together, or neither (empty means "no limit"). They can't be equal, and a shift can't run over 20 hours.
const hoursRules = [
  body('opens_at').optional({ checkFalsy: true }).matches(TIME).withMessage('Opening time must look like 09:00'),
  body('closes_at').optional({ checkFalsy: true }).matches(TIME).withMessage('Closing time must look like 22:00'),
  body('closes_at').custom((value, { req }) => {
    const opens = req.body.opens_at;
    if (Boolean(opens) !== Boolean(value)) {
      throw new Error('Set both an opening and a closing time, or leave both empty');
    }
    if (!opens || !value) return true;

    const open = minutes(opens);
    const close = minutes(value);
    if (open === close) throw new Error('Opening and closing time cannot be the same');
    const span = close > open ? close - open : close - open + 1440;
    if (span > MAX_SHIFT_MINUTES) throw new Error('A shift cannot be longer than 20 hours');
    return true;
  }),
];

const createBranchRules = [
  body('branch_name').trim().notEmpty().withMessage('branch_name is required'),
  ...hoursRules,
  validate,
];

const updateBranchRules = [
  param('id').isInt({ min: 1, max: 2147483647 }).withMessage('Invalid branch id'),
  body('branch_name').optional().trim().notEmpty().withMessage('branch_name cannot be empty'),
  body('is_active').optional().isBoolean(),
  ...hoursRules,
  validate,
];

const branchIdRule = [
  param('id').isInt({ min: 1, max: 2147483647 }).withMessage('Invalid branch id'),
  validate,
];

module.exports = { createBranchRules, updateBranchRules, branchIdRule };