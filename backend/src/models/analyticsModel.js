const pool = require('../config/db');
const { manilaToday, shiftDate } = require('../utils/dates');
const TZ = "Asia/Manila";

// Callers that ask at the same moment share one query. The short lifetime keeps stock figures fresh.
const shared = new Map();
const lastGood = new Map();
function share(key, ttlMs, fn, { staleOk = false } = {}) {
  if (process.env.NODE_ENV === 'test' || process.env.VITEST) return fn(); // no caching under test
  const hit = shared.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.promise;
  const promise = fn().then(
    (value) => { lastGood.set(key, value); return value; },
    (err) => {
      shared.delete(key); // never keep a failure
      // If the database hiccups, the last good copy keeps the page working.
      if (staleOk && lastGood.has(key)) {
        console.warn(`Using last known ${key} after error:`, err.message);
        return lastGood.get(key);
      }
      throw err;
    }
  );
  shared.set(key, { at: Date.now(), promise });
  return promise;
}

// Completed days only (yesterday back N days), Manila time, all active branches.
async function getDailyItemSales(windowDays) {
  const to = manilaToday();
  const from = shiftDate(to, -windowDays);
  const { rows } = await pool.query(
    `SELECT t.branch_id, ti.item_id,
            to_char((t.transaction_at AT TIME ZONE '${TZ}')::date, 'YYYY-MM-DD') AS sale_date,
            SUM(ti.quantity) AS qty
      FROM transactions t
      JOIN transaction_items ti ON ti.transaction_id = t.transaction_id
      JOIN branches b ON b.branch_id = t.branch_id AND b.is_active = true
      WHERE t.status IN ('paid','unpaid')
        AND t.transaction_at >= (($1::date)::timestamp AT TIME ZONE '${TZ}')
        AND t.transaction_at <  (($2::date)::timestamp AT TIME ZONE '${TZ}')
      GROUP BY 1, 2, 3`,
    [from, to]
  );
  return rows.map((r) => ({ ...r, qty: Number(r.qty) }));
}

// Earliest day each branch recorded a sale (used for the "fewer than N days" rule).
async function getFirstSaleDays() {
  const { rows } = await pool.query(
    `SELECT branch_id,
            to_char(MIN(transaction_at) AT TIME ZONE '${TZ}', 'YYYY-MM-DD') AS first_day
      FROM transactions WHERE status IN ('paid', 'unpaid') GROUP BY branch_id`
  );
  return new Map(rows.map((r) => [r.branch_id, r.first_day]));
}

async function getActiveItems() {
  const { rows } = await pool.query(
    'SELECT item_id, item_name, category FROM menu_items WHERE is_available = true'
  );
  return rows;
}

async function getBomRows() {
  return share('bom', 5000, fetchBomRows, { staleOk: true });
}

async function fetchBomRows() {
  const { rows } = await pool.query(
    'SELECT item_id, ingredient_id, quantity_per_unit FROM bill_of_materials'
  );
  return rows;
}

async function getStockRows(branchId) {
  const all = await share('stock:all', 5000, fetchAllStockRows, { staleOk: true });
  return branchId == null ? all : all.filter((r) => r.branch_id === branchId);
}

async function fetchAllStockRows() {
  const { rows } = await pool.query(
    `SELECT inv.branch_id, inv.ingredient_id, ing.ingredient_name, ing.unit, inv.quantity_on_hand
      FROM inventory inv
      JOIN ingredients ing ON ing.ingredient_id = inv.ingredient_id
      JOIN branches b ON b.branch_id = inv.branch_id AND b.is_active = true
      ORDER BY inv.branch_id, inv.ingredient_id`
  );
  return rows;
}

// One row per branch/item/day: repeat visits update it instead of adding more.
async function upsertForecast({ branch_id, item_id, forecast_date, moving_avg_qty, trend_label, recommendation, reorder_qty }) {
  await pool.query(
    `INSERT INTO ai_forecasts
        (branch_id, item_id, computed_date, moving_avg_qty, trend_label, recommendation, reorder_qty, computed_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
      ON CONFLICT (branch_id, item_id, computed_date)
      DO UPDATE SET moving_avg_qty = EXCLUDED.moving_avg_qty, trend_label = EXCLUDED.trend_label,
                    recommendation = EXCLUDED.recommendation, reorder_qty = EXCLUDED.reorder_qty,
                    computed_at = NOW()`,
    [branch_id, item_id, forecast_date, moving_avg_qty, trend_label, recommendation, reorder_qty]
  );
}

async function getFoodCostingData() {
  const { rows } = await pool.query(`
    SELECT mi.item_id, mi.item_name, mi.category, mi.selling_price, mi.is_available,
            COUNT(b.bom_id) AS bom_count,
            SUM(b.quantity_per_unit * ing.unit_cost) AS cost_per_serving
    FROM menu_items mi
    LEFT JOIN bill_of_materials b ON b.item_id = mi.item_id
    LEFT JOIN ingredients ing ON ing.ingredient_id = b.ingredient_id
    GROUP BY mi.item_id
    ORDER BY mi.item_name ASC
  `);

  const round1 = (n) => Math.round(n * 10) / 10;
  const round2 = (n) => Math.round(n * 100) / 100;

  return rows.map((r) => {
    const price = Number(r.selling_price);
    const bomCount = Number(r.bom_count);
    const cost = bomCount > 0 ? round2(Number(r.cost_per_serving)) : null;
    const costed = cost !== null && price > 0;
    return {
      item_id: r.item_id,
      item_name: r.item_name,
      category: r.category,
      is_available: r.is_available,
      selling_price: price,
      bom_count: bomCount,
      cost_per_serving: cost,
      gross_margin: costed ? round2(price - cost) : null,
      margin_percent: costed ? round1(((price - cost) / price) * 100) : null,
      food_cost_percent: costed ? round1((cost / price) * 100) : null,
    };
  });
}

async function getBranchDashboardStats(from = manilaToday(), to = from) {
  const { rows } = await pool.query(
    `
    WITH n AS (
      SELECT ($1::date)::timestamp AS from_ts,
              LEAST(($2::date + 1)::timestamp, NOW() AT TIME ZONE '${TZ}') AS cur_end,
              ($2::date - $1::date + 1) AS len
    ),
    w AS (
      SELECT from_ts, cur_end,
              from_ts - len * INTERVAL '1 day' AS prev_from,
              cur_end - len * INTERVAL '1 day' AS prev_end
      FROM n
    )
    SELECT b.branch_id, b.branch_name,
      COALESCE(SUM(t.total_amount) FILTER (WHERE t.local_ts >= w.from_ts AND t.local_ts < w.cur_end), 0) AS sales_now,
      COUNT(t.transaction_id) FILTER (WHERE t.local_ts >= w.from_ts AND t.local_ts < w.cur_end) AS tx_now,
      COALESCE(SUM(t.total_amount) FILTER (WHERE t.local_ts >= w.prev_from AND t.local_ts < w.prev_end), 0) AS sales_prev,
      COUNT(t.transaction_id) FILTER (WHERE t.local_ts >= w.prev_from AND t.local_ts < w.prev_end) AS tx_prev
    FROM branches b
    CROSS JOIN w
    LEFT JOIN (
      SELECT branch_id, transaction_id, total_amount, transaction_at AT TIME ZONE '${TZ}' AS local_ts
      FROM transactions
      WHERE status = 'paid'
        AND transaction_at >= (($1::date - ($2::date - $1::date + 1))::timestamp AT TIME ZONE '${TZ}')
        AND transaction_at <  (($2::date + 1)::timestamp AT TIME ZONE '${TZ}')
    ) t ON t.branch_id = b.branch_id
    WHERE b.is_active = true
    GROUP BY b.branch_id, b.branch_name, w.from_ts, w.cur_end, w.prev_from, w.prev_end
    ORDER BY b.branch_name ASC
    `,
    [from, to]
  );

  // pg returns NUMERIC and COUNT as strings, so convert here once.
  return rows.map((r) => ({
    branch_id: r.branch_id,
    branch_name: r.branch_name,
    sales_today: Number(r.sales_now),
    transactions_today: Number(r.tx_now),
    sales_yesterday: Number(r.sales_prev),
    transactions_yesterday: Number(r.tx_prev),
  }));
}

// Orders so far today vs. the average count by this same time of day over the previous N days.
async function getBranchPaceStats(windowDays) {
  return share(`pace:${windowDays}`, 15000, () => fetchBranchPaceStats(windowDays));
}

async function fetchBranchPaceStats(windowDays) {
  const { rows } = await pool.query(
    `
    SELECT b.branch_id,
      COUNT(t.transaction_id) FILTER (WHERE t.local_ts::date = n.now_ts::date) AS today_count,
      (COUNT(t.transaction_id) FILTER (WHERE t.local_ts::date < n.now_ts::date))::numeric / $1::int AS baseline_avg
    FROM branches b
    CROSS JOIN (SELECT NOW() AT TIME ZONE '${TZ}' AS now_ts) n
    LEFT JOIN (
      SELECT branch_id, transaction_id, transaction_at AT TIME ZONE '${TZ}' AS local_ts
      FROM transactions
      WHERE status IN ('paid','unpaid') AND transaction_at >= NOW() - (($1::int + 2) * INTERVAL '1 day')
    ) t ON t.branch_id = b.branch_id
        AND t.local_ts::date >= n.now_ts::date - $1::int
        AND t.local_ts::time <= n.now_ts::time
    WHERE b.is_active = true
    GROUP BY b.branch_id
    `,
    [windowDays]
  );
  return rows.map((r) => ({
    branch_id: r.branch_id,
    today_count: Number(r.today_count),
    baseline_avg: Number(r.baseline_avg),
  }));
}

// Per branch, so the page can aggregate or filter without another request.
// Items sold (paid or unpaid) in a date range. No arguments = today.
async function getTopItems(from = manilaToday(), to = from) {
  const { rows } = await pool.query(
    `
    SELECT t.branch_id, ti.item_id, mi.item_name, SUM(ti.quantity) AS total_sold
    FROM transaction_items ti
    JOIN transactions t ON t.transaction_id = ti.transaction_id
    JOIN menu_items mi ON mi.item_id = ti.item_id
    WHERE t.status IN ('paid','unpaid')
      AND t.transaction_at >= (($1::date)::timestamp AT TIME ZONE '${TZ}')
      AND t.transaction_at <  (($2::date + 1)::timestamp AT TIME ZONE '${TZ}')
    GROUP BY t.branch_id, ti.item_id, mi.item_name
    `,
    [from, to]
  );
  return rows.map((r) => ({ ...r, total_sold: Number(r.total_sold) }));
}

async function getLowStockActiveBranches() {
  const { rows } = await pool.query(`
    SELECT inv.branch_id, b.branch_name, ing.ingredient_name, ing.unit, inv.quantity_on_hand, inv.reorder_threshold
    FROM inventory inv
    JOIN ingredients ing ON ing.ingredient_id = inv.ingredient_id
    JOIN branches b ON b.branch_id = inv.branch_id
    WHERE b.is_active = true AND inv.quantity_on_hand <= inv.reorder_threshold
    ORDER BY (inv.quantity_on_hand - inv.reorder_threshold) ASC
  `);
  return rows.map((r) => ({
    ...r,
    quantity_on_hand: Number(r.quantity_on_hand),
    reorder_threshold: Number(r.reorder_threshold),
  }));
}

async function getLatestForecasts() {
  const { rows } = await pool.query(`
    SELECT DISTINCT ON (f.branch_id, f.item_id)
      f.branch_id, b.branch_name, f.item_id, mi.item_name,
      f.trend_label, f.recommendation, f.reorder_qty, f.computed_at
    FROM ai_forecasts f
    JOIN menu_items mi ON mi.item_id = f.item_id
    JOIN branches b ON b.branch_id = f.branch_id
    WHERE b.is_active = true
      AND f.computed_date >= (NOW() AT TIME ZONE '${TZ}')::date - 2
    ORDER BY f.branch_id, f.item_id, f.computed_date DESC, f.computed_at DESC
  `);
  return rows.map((r) => ({ ...r, reorder_qty: Number(r.reorder_qty) || 0 }));
}

async function getUnpaidReceivables() {
  const { rows } = await pool.query(`
    SELECT t.branch_id, COUNT(*) AS bills, COALESCE(SUM(t.total_amount), 0) AS amount
    FROM transactions t
    JOIN branches b ON b.branch_id = t.branch_id AND b.is_active = true
    WHERE t.status = 'unpaid'
    GROUP BY t.branch_id
  `);
  return rows.map((r) => ({ branch_id: r.branch_id, bills: Number(r.bills), amount: Number(r.amount) }));
}

// Side-by-side numbers for each active branch over a date range (Manila days, inclusive).
async function getBranchComparison(from, to) {
  const { rows } = await pool.query(
    `
    WITH win AS (
      SELECT (($1::date)::timestamp AT TIME ZONE '${TZ}') AS from_ts,
              (($2::date + 1)::timestamp AT TIME ZONE '${TZ}') AS to_ts
    ),
    paid AS (
      SELECT t.* FROM transactions t, win
      WHERE t.status = 'paid' AND t.transaction_at >= win.from_ts AND t.transaction_at < win.to_ts
    ),
    agg AS (
      SELECT branch_id,
              COUNT(*) AS orders,
              COALESCE(SUM(total_amount), 0) AS sales,
              COALESCE(SUM(vat_amount), 0) AS vat_amount,
              COALESCE(SUM(pwd_discount), 0) AS pwd_discount,
              COUNT(*) FILTER (WHERE order_type = 'dine-in') AS dine_in,
              COUNT(*) FILTER (WHERE order_type = 'take-out') AS take_out,
              COUNT(*) FILTER (WHERE order_type = 'delivery') AS delivery
      FROM paid GROUP BY branch_id
    ),
    top AS (
      SELECT DISTINCT ON (p.branch_id) p.branch_id, mi.item_name, SUM(ti.quantity) AS qty
      FROM paid p
      JOIN transaction_items ti ON ti.transaction_id = p.transaction_id
      JOIN menu_items mi ON mi.item_id = ti.item_id
      GROUP BY p.branch_id, mi.item_id, mi.item_name
      ORDER BY p.branch_id, SUM(ti.quantity) DESC, mi.item_name
    ),
    open_bills AS (
      SELECT branch_id, COUNT(*) AS bills, COALESCE(SUM(total_amount), 0) AS amount
      FROM transactions WHERE status = 'unpaid' GROUP BY branch_id
    ),
    low AS (
      SELECT branch_id, COUNT(*) AS n FROM inventory WHERE quantity_on_hand <= reorder_threshold GROUP BY branch_id
    )
    SELECT b.branch_id, b.branch_name,
            COALESCE(a.orders, 0) AS orders, COALESCE(a.sales, 0) AS sales,
            COALESCE(a.vat_amount, 0) AS vat_amount, COALESCE(a.pwd_discount, 0) AS pwd_discount,
            COALESCE(a.dine_in, 0) AS dine_in, COALESCE(a.take_out, 0) AS take_out, COALESCE(a.delivery, 0) AS delivery,
            top.item_name AS top_item, top.qty AS top_item_qty,
            COALESCE(o.bills, 0) AS unpaid_bills, COALESCE(o.amount, 0) AS unpaid_amount,
            COALESCE(l.n, 0) AS low_stock_count
    FROM branches b
    LEFT JOIN agg a ON a.branch_id = b.branch_id
    LEFT JOIN top ON top.branch_id = b.branch_id
    LEFT JOIN open_bills o ON o.branch_id = b.branch_id
    LEFT JOIN low l ON l.branch_id = b.branch_id
    WHERE b.is_active = true
    ORDER BY b.branch_name ASC
    `,
    [from, to]
  );
  const round2 = (n) => Math.round(Number(n) * 100) / 100;
  return rows.map((r) => {
    const orders = Number(r.orders);
    const sales = round2(r.sales);
    return {
      branch_id: r.branch_id, branch_name: r.branch_name,
      sales, orders, avg_order_value: orders ? round2(sales / orders) : 0,
      dine_in: Number(r.dine_in), take_out: Number(r.take_out), delivery: Number(r.delivery),
      vat_amount: round2(r.vat_amount), pwd_discount: round2(r.pwd_discount),
      top_item: r.top_item ? { name: r.top_item, quantity: Number(r.top_item_qty) } : null,
      unpaid_bills: Number(r.unpaid_bills), unpaid_amount: round2(r.unpaid_amount),
      low_stock_count: Number(r.low_stock_count),
    };
  });
}

async function getDashboardData(windowDays, range = {}) {
  const from = range.from ?? manilaToday();
  const to = range.to ?? from;
  const [branches, pace, topItems, lowStock, forecasts, unpaid, activeItems] = await Promise.all([
    getBranchDashboardStats(from, to),
    getBranchPaceStats(windowDays),
    getTopItems(from, to),
    getLowStockActiveBranches(),
    getLatestForecasts(),
    getUnpaidReceivables(),
    getActiveItems(),
  ]);
  return { branches, pace, topItems, lowStock, forecasts, unpaid, activeItems };
}

module.exports = {
  getDailyItemSales, getFirstSaleDays, getActiveItems, getBomRows, getStockRows, upsertForecast,
  getBranchDashboardStats, getBranchPaceStats, getTopItems, getLowStockActiveBranches,
  getLatestForecasts, getDashboardData, getBranchComparison,
  getFoodCostingData,
};

// Load stock and recipes once at startup so the first Analytics visit is instant.
if (process.env.NODE_ENV !== 'test') {
  setTimeout(() => {
    getStockRows(null).catch((e) => console.warn('Warm-up (stock) failed:', e.message));
    getBomRows().catch((e) => console.warn('Warm-up (recipes) failed:', e.message));
  }, 2000);
}