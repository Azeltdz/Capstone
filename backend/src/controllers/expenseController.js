const { createExpense, listExpenses } = require('../models/expenseModel');
const { getBranchById } = require('../models/branchModel');

async function addExpense(req, res, next) {
  try {
    const branch_id = req.user.role === 'cashier' ? req.user.branch_id : req.body.branch_id;
    if (!branch_id) return res.status(400).json({ message: 'branch_id is required' });
    if (req.user.role !== 'cashier' && !(await getBranchById(branch_id))) {
      return res.status(404).json({ message: 'Branch not found' });
    }
    const { description, category, amount, expense_date, notes } = req.body;
    const expense = await createExpense({
      branch_id, recorded_by: req.user.user_id, description, category, amount, expense_date, notes,
    });
    res.status(201).json({ message: 'Expense added', expense });
  } catch (err) { next(err); }
}

async function getExpenses(req, res, next) {
  try {
    const branch_id = req.user.role === 'cashier' ? req.user.branch_id : req.query.branch_id;
    res.json(await listExpenses({ branch_id, date: req.query.date }));
  } catch (err) { next(err); }
}

module.exports = { addExpense, getExpenses };