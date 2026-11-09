const pool = require('../config/db');

async function getAllBranches() {
  const { rows } = await pool.query(
    'SELECT * FROM branches ORDER BY branch_id ASC'
  );
  return rows;
}

async function getBranchById(id) {
  const { rows } = await pool.query(
    'SELECT * FROM branches WHERE branch_id = $1',
    [id]
  );
  return rows[0];
}

async function createBranch({ branch_name, location, contact_number, opens_at, closes_at }) {
  const { rows } = await pool.query(
    `INSERT INTO branches (branch_name, location, contact_number, opens_at, closes_at)
      VALUES ($1, $2, $3, $4::time, $5::time)
      RETURNING *`,
    [branch_name, location, contact_number, opens_at || null, closes_at || null]
  );
  return rows[0];
}

async function updateBranch(id, fields) {
  const has = (k) => Object.prototype.hasOwnProperty.call(fields, k);
  const { rows } = await pool.query(
    `UPDATE branches
      SET branch_name = COALESCE($1, branch_name),
          location = COALESCE($2, location),
          contact_number = COALESCE($3, contact_number),
          is_active = COALESCE($4, is_active),
          opens_at = CASE WHEN $5::boolean THEN $6::time ELSE opens_at END,
          closes_at = CASE WHEN $7::boolean THEN $8::time ELSE closes_at END
      WHERE branch_id = $9
     RETURNING *`,
    [
      fields.branch_name, fields.location, fields.contact_number, fields.is_active,
      has('opens_at'), fields.opens_at || null, has('closes_at'), fields.closes_at || null, id,
    ]
  );
  return rows[0];
}

async function queryWithRetry(sql, values) {
  try {
    return await pool.query(sql, values);
  } catch (err) {
    if (/Connection terminated|ECONNRESET|ETIMEDOUT/i.test(err?.message ?? '')) {
      return pool.query(sql, values); // the pool opens a fresh connection for the retry
    }
    throw err;
  }
}

async function getBranchesWithStats() {
  // One pass over today's paid sales, using the index on transaction_at (no function on the column),
  // then join it to the branches. The staff count is a separate, cheap grouped count.
  const { rows } = await pool.query(`
    WITH day AS (
      SELECT ((NOW() AT TIME ZONE 'Asia/Manila')::date::timestamp AT TIME ZONE 'Asia/Manila') AS start_ts
    ),
    sales AS (
      SELECT t.branch_id, SUM(t.total_amount) AS amount
      FROM transactions t, day
      WHERE t.status = 'paid'
        AND t.transaction_at >= day.start_ts
        AND t.transaction_at <  day.start_ts + INTERVAL '1 day'
      GROUP BY t.branch_id
    ),
    staff AS (
      SELECT branch_id, COUNT(*) AS n
      FROM users
      WHERE is_active = true AND branch_id IS NOT NULL
      GROUP BY branch_id
    )
    SELECT b.*,
          COALESCE(st.n, 0) AS staff_count,
          COALESCE(sa.amount, 0) AS sales_today
    FROM branches b
    LEFT JOIN staff st ON st.branch_id = b.branch_id
    LEFT JOIN sales sa ON sa.branch_id = b.branch_id
    ORDER BY b.branch_name ASC
  `);
  return rows;
}

async function deleteBranchById(id) {
  try {
    const { rows } = await pool.query('DELETE FROM branches WHERE branch_id = $1 RETURNING *', [id]);
    return rows[0];
  } catch (err) {
    if (err.code === '23503') {
      const e = new Error('Cannot delete branch: it still has staff, tables, inventory, or transaction records.');
      e.statusCode = 400;
      throw e;
    }
    throw err;
  }
}

module.exports = { getAllBranches, getBranchById, createBranch, updateBranch, getBranchesWithStats, deleteBranchById, queryWithRetry };