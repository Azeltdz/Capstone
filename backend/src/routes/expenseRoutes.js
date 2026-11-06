const express = require('express');
const router = express.Router();
const { addExpense, getExpenses } = require('../controllers/expenseController');
const { protect } = require('../middleware/authMiddleware');
const { createExpenseRules, listExpenseRules } = require('../middleware/validators/expenseValidators');

router.use(protect);
router.post('/', createExpenseRules, addExpense);
router.get('/', listExpenseRules, getExpenses);

module.exports = router;