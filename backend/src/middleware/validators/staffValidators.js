const { body, validationResult } = require('express-validator');

const ROLES = ['owner', 'cashier', 'kitchen'];

const validate = (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });
  next();
};

const createStaffRules = [
  body('full_name').notEmpty().withMessage('Full name is required'),
  body('user_name').isLength({ min: 3 }).withMessage('Username must be at least 3 characters'),
  body('password').isLength({ min: 6 }).withMessage('Password must be at least 6 characters'),
  body('role').isIn(ROLES).withMessage('Role must be owner, cashier or kitchen'),
  validate,
];

const updateStaffRules = [
  body('full_name').optional().notEmpty(),
  body('role').optional().isIn(ROLES).withMessage('Role must be owner, cashier or kitchen'),
  body('is_active').optional().isBoolean(),
  validate,
];

module.exports = { createStaffRules, updateStaffRules };