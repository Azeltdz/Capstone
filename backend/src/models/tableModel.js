const pool = require('../config/db');

const DEFAULT_CAPACITY = 4;
const httpError = (statusCode, message) => Object.assign(new Error(message), { statusCode });

async function getTablesByBranch(branchId) {
  const { rows } = await pool.query(
    `SELECT tb.table_id, tb.branch_id, tb.table_number, tb.guest_capacity, tb.status,
            COALESCE(p.parties, '[]'::json) AS parties,
            COALESCE(p.party_count, 0)::int AS party_count,
            COALESCE(p.seats_taken, 0)::int AS seats_taken,
            GREATEST(COALESCE(tb.guest_capacity, 4) - COALESCE(p.seats_taken, 0), 0)::int AS seats_left,
            p.first_id AS seated_transaction_id, p.first_customer AS seated_customer,
            COALESCE(p.seats_taken, 0)::int AS seated_guests, p.first_at AS seated_at,
            p.first_cashier AS seated_cashier, p.total AS seated_total,
            CASE WHEN p.unpaid_count > 0 THEN 'unpaid' WHEN p.party_count > 0 THEN 'paid' END AS seated_payment_status,
            p.first_order_status AS seated_order_status
        FROM tables tb
        LEFT JOIN LATERAL (
          SELECT json_agg(json_build_object(
                  'transaction_id', x.transaction_id, 'customer_name', x.customer_name, 'guest_count', x.guest_count,
                  'transaction_at', x.transaction_at, 'total_amount', x.total_amount,
                  'payment_status', x.status, 'order_status', x.order_status, 'cashier_name', x.cashier_name
                ) ORDER BY x.transaction_at, x.transaction_id) AS parties,
                COUNT(*) AS party_count,
                COALESCE(SUM(x.guest_count), 0) AS seats_taken,
                COUNT(*) FILTER (WHERE x.status = 'unpaid') AS unpaid_count,
                SUM(x.total_amount) AS total,
                (array_agg(x.transaction_id ORDER BY x.transaction_at, x.transaction_id))[1] AS first_id,
                (array_agg(x.customer_name ORDER BY x.transaction_at, x.transaction_id))[1] AS first_customer,
                (array_agg(x.cashier_name ORDER BY x.transaction_at, x.transaction_id))[1] AS first_cashier,
                (array_agg(x.order_status ORDER BY x.transaction_at, x.transaction_id))[1] AS first_order_status,
                MIN(x.transaction_at) AS first_at
            FROM (SELECT t.*, u.full_name AS cashier_name
                    FROM transactions t JOIN users u ON u.user_id = t.cashier_id
                  WHERE t.table_id = tb.table_id AND t.status IN ('paid', 'unpaid') AND t.cleared_at IS NULL) x
        ) p ON tb.status = 'occupied'
      WHERE tb.branch_id = $1 AND tb.is_active = true
      ORDER BY tb.table_number ASC`,
    [branchId]
  );
  return rows;
}

async function getTableById(id) {
  const { rows } = await pool.query('SELECT * FROM tables WHERE table_id = $1', [id]);
  return rows[0];
}

async function releaseTableById(id, transactionId = null) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: [tb] } = await client.query('SELECT * FROM tables WHERE table_id = $1 FOR UPDATE', [id]);
    if (!tb) { await client.query('ROLLBACK'); return undefined; }

    const ACTIVE = `table_id = $1 AND status IN ('paid', 'unpaid') AND cleared_at IS NULL`;
    if (transactionId) {
      const { rows: [p] } = await client.query(
        `SELECT transaction_id, status FROM transactions WHERE transaction_id = $2 AND ${ACTIVE}`, [id, transactionId]);
      if (!p) throw httpError(404, 'That party is not seated at this table.');
      if (p.status === 'unpaid') throw httpError(409, 'Settle payment before clearing the table.');
      await client.query(
        `UPDATE transactions SET cleared_at = NOW(), order_status = 'completed' WHERE transaction_id = $1`,
        [transactionId]
      );
    } else {
      const { rows: [u] } = await client.query(
        `SELECT COUNT(*)::int AS n FROM transactions WHERE ${ACTIVE} AND status = 'unpaid'`, [id]);
      if (u.n) throw httpError(409, 'Settle payment before clearing the table.');
      await client.query(
        `UPDATE transactions SET cleared_at = NOW(), order_status = 'completed' WHERE ${ACTIVE}`,
        [id]
      );
    }

    const { rows: [left] } = await client.query(`SELECT COUNT(*)::int AS n FROM transactions WHERE ${ACTIVE}`, [id]);
    if (!left.n) await client.query(`UPDATE tables SET status = 'available' WHERE table_id = $1`, [id]);

    const { rows: [after] } = await client.query('SELECT * FROM tables WHERE table_id = $1', [id]);
    await client.query('COMMIT');
    return after;
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch { /* ignore */ }
    throw err;
  } finally {
    client.release();
  }
}

async function applyLayout(branchId, count, capacities = []) {
  const wanted = new Map(capacities.map((c) => [Number(c.table_number), Number(c.guest_capacity)]));
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT 1 FROM branches WHERE branch_id = $1 FOR UPDATE', [branchId]); // serializes edits
    const { rows: existing } = await client.query('SELECT * FROM tables WHERE branch_id = $1 FOR UPDATE', [branchId]);
    const byNumber = new Map(existing.map((t) => [t.table_number, t]));

    const blocked = existing.filter((t) => t.is_active && t.table_number > count && t.status === 'occupied');
    if (blocked.length) {
      throw httpError(
        409,
        `Free table ${blocked.map((t) => t.table_number).join(', ')} before removing ${blocked.length === 1 ? 'it' : 'them'}.`
      );
    }

    for (let n = 1; n <= count; n++) {
      const t = byNumber.get(n);
      const seats = wanted.get(n);
      if (!t) {
        await client.query(
          `INSERT INTO tables (branch_id, table_number, guest_capacity, status) VALUES ($1, $2, $3, 'available')`,
          [branchId, n, seats ?? DEFAULT_CAPACITY]
        );
      } else if (!t.is_active) {
        await client.query(
          `UPDATE tables SET is_active = true, status = 'available',
                  guest_capacity = COALESCE($2, guest_capacity) WHERE table_id = $1`,
          [t.table_id, seats ?? null]
        );
      } else if (seats !== undefined && seats !== t.guest_capacity) {
        await client.query('UPDATE tables SET guest_capacity = $2 WHERE table_id = $1', [t.table_id, seats]);
      }
    }

    await client.query(
      'UPDATE tables SET is_active = false WHERE branch_id = $1 AND is_active = true AND table_number > $2',
      [branchId, count]
    );
    await client.query('UPDATE branches SET table_count = $2 WHERE branch_id = $1', [branchId, count]);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

module.exports = { getTablesByBranch, getTableById, releaseTableById, applyLayout };