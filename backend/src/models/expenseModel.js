const pool = require('../config/db');
const { TZ, manilaToday } = require('../utils/dates');

async function createExpense({ branch_id, recorded_by, description, category, amount, expense_date, notes }) {
  const { rows } = await pool.query(
    `INSERT INTO expenses (branch_id, recorded_by, description, category, amount, expense_date, notes)
      VALUES ($1, $2, $3, $4, $5, $6::date, $7)
     RETURNING *`,
    [branch_id, recorded_by, description, category, amount, expense_date || manilaToday(), notes || null]
  );
  return rows[0];
}

async function listExpenses({ branch_id, date }) {
  const conds = [];
  const vals = [];
  if (branch_id) { vals.push(branch_id); conds.push(`e.branch_id = $${vals.length}`); }
  if (date) { vals.push(date); conds.push(`e.expense_date = $${vals.length}::date`); }
  const { rows } = await pool.query(
    `SELECT e.*, to_char(e.created_at AT TIME ZONE '${TZ}', 'YYYY-MM-DD HH24:MI') AS created_at_manila,
      u.full_name AS recorded_by_name, b.branch_name
      FROM expenses e
      JOIN users u ON u.user_id = e.recorded_by
      JOIN branches b ON b.branch_id = e.branch_id
      ${conds.length ? `WHERE ${conds.join(' AND ')}` : ''}
      ORDER BY e.expense_date DESC, e.created_at DESC
      LIMIT 500`,
    vals
  );
  return rows;
}

module.exports = { createExpense, listExpenses };