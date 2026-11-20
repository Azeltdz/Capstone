const pool = require('../config/db');
const { TZ } = require('../utils/dates');

const EXPORT_LIMIT = 50000;
const SORT_COLUMNS = { time: 't.transaction_at', total: 't.total_amount' };
const BUCKET_PATTERNS = { hour: 'HH24', day: 'YYYY-MM-DD', month: 'YYYY-MM' };
const money = (n) => Math.round(Number(n) * 100) / 100;

const FROM_LIST = `FROM transactions t
  JOIN users u ON u.user_id = t.cashier_id
  JOIN branches b ON b.branch_id = t.branch_id
  LEFT JOIN tables tb ON tb.table_id = t.table_id`;

function parseOrderSearch(text) {
  const m = /^(#)?(?:(t|tx|txn)-?)?(\d*)$/i.exec(text);
  if (!m) return null;
  const [, hash, token, digits] = m;
  if (!hash && token?.toLowerCase() !== 'txn' && digits === '') return null;
  return digits;
}

const PAY_STATUS = new Set(['paid', 'unpaid', 'voided']);

function buildWhere(f, { branch = true, search = true, status = 'paid' } = {}) {
  if (!PAY_STATUS.has(status)) throw new Error('invalid payment status');
  const values = [f.from, f.to];
  const when = status === 'paid' ? 'COALESCE(t.paid_at, t.transaction_at)' : 't.transaction_at';
  const conditions = [
    `t.status = '${status}'`,
    `${when} >= (($1::date)::timestamp AT TIME ZONE '${TZ}')`,
    `${when} < (($2::date + 1)::timestamp AT TIME ZONE '${TZ}')`,
  ];

  if (branch && f.branchId) {
    values.push(f.branchId);
    conditions.push(`t.branch_id = $${values.length}`);
  }
  if (f.orderType) {
    values.push(f.orderType);
    conditions.push(`t.order_type = $${values.length}`);
  }
  if (search && f.search) {
    const digits = parseOrderSearch(f.search);

    if (digits !== '') {
      const escaped = f.search.replace(/[\\%_]/g, '\\$&'); // a typed % or _ stays literal
      values.push(`${escaped}%`);                          // names: starts with what was typed
      const like = `$${values.length}`;
      let clause = `u.full_name ILIKE ${like} OR t.customer_name ILIKE ${like}`;

      if (digits !== null) {
        values.push(`${digits}%`);
        const digitsLike = `$${values.length}`;
        clause += digits.startsWith('0')
          ? ` OR (CASE WHEN t.transaction_id < 10000 THEN LPAD(t.transaction_id::text, 4, '0') ELSE t.transaction_id::text END) LIKE ${digitsLike}`
          : ` OR t.transaction_id::text LIKE ${digitsLike}`;
      }
      conditions.push(`(${clause})`);
    }
  }
  return { where: conditions.join(' AND '), values };
}

async function countRows(f) {
  const { where, values } = buildWhere(f);
  const { rows } = await pool.query(`SELECT COUNT(*) AS count ${FROM_LIST} WHERE ${where}`, values);
  return Number(rows[0].count);
}

async function fetchRows(f, limit, offset) {
  const { where, values } = buildWhere(f);
  const dir = f.dir === 'asc' ? 'ASC' : 'DESC';
  const { rows } = await pool.query(
    `SELECT t.transaction_id, t.branch_id, b.branch_name, u.full_name AS cashier_name,
            t.customer_name, t.guest_count, t.order_type, tb.table_number,
            t.total_amount, t.payment_method, t.transaction_at,
            t.subtotal_amount, t.vatable_sales, t.vat_amount, t.vat_exempt_sales, t.pwd_discount,
            t.amount_tendered, t.status AS payment_status, t.order_status
      ${FROM_LIST}
      WHERE ${where}
      ORDER BY ${SORT_COLUMNS[f.sort]} ${dir}, t.transaction_id ${dir}
      LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
    [...values, limit, offset]
  );
    return rows.map((r) => ({
    ...r,
    total_amount: money(r.total_amount),
    vat_amount: r.vat_amount === null ? null : money(r.vat_amount),
    pwd_discount: money(r.pwd_discount),
  }));
}

async function listTransactions(f) {
  const total = await countRows(f);
  const pageCount = Math.max(1, Math.ceil(total / f.pageSize));
  const page = Math.min(f.page, pageCount); // asking for a page past the end returns the last page
  const rows = total ? await fetchRows(f, f.pageSize, (page - 1) * f.pageSize) : [];
  return { rows, total, page, page_count: pageCount, page_size: f.pageSize };
}

// Totals cover every matching row, not just the visible page.
async function getSummary(f) {
  const { where, values } = buildWhere(f);
  const { rows } = await pool.query(
    `SELECT t.payment_method, COUNT(*) AS count, COALESCE(SUM(t.total_amount), 0) AS amount
      FROM transactions t
      JOIN users u ON u.user_id = t.cashier_id
      WHERE ${where}
      GROUP BY t.payment_method
      ORDER BY amount DESC`,
    values
  );
  const by_payment = rows.map((r) => ({ method: r.payment_method, count: Number(r.count), amount: money(r.amount) }));
  const count = by_payment.reduce((s, p) => s + p.count, 0);
  const total = money(by_payment.reduce((s, p) => s + p.amount, 0));

  const { rows: [tax] } = await pool.query(
    `SELECT COALESCE(SUM(t.vatable_sales), 0) AS vatable_sales,
            COALESCE(SUM(t.vat_amount), 0) AS vat_amount,
            COALESCE(SUM(t.vat_exempt_sales), 0) AS vat_exempt_sales,
            COALESCE(SUM(t.pwd_discount), 0) AS pwd_discount,
            COUNT(*) FILTER (WHERE t.pwd_discount > 0) AS pwd_orders
      FROM transactions t
      JOIN users u ON u.user_id = t.cashier_id
      WHERE ${where}`,
    values
  );

  const open = buildWhere(f, { status: 'unpaid' });
  const { rows: [unpaid] } = await pool.query(
    `SELECT COUNT(*) AS count, COALESCE(SUM(t.total_amount), 0) AS amount
      FROM transactions t
      JOIN users u ON u.user_id = t.cashier_id
      WHERE ${open.where}`,
    open.values
  );

  return {
    total_sales: total, count, avg_order_value: count ? money(total / count) : 0, by_payment,
    vatable_sales: money(tax.vatable_sales), vat_amount: money(tax.vat_amount),
    vat_exempt_sales: money(tax.vat_exempt_sales), pwd_discount: money(tax.pwd_discount),
    pwd_orders: Number(tax.pwd_orders),
    unpaid_count: Number(unpaid.count), unpaid_amount: money(unpaid.amount),
  };
}

async function getTrendRows(f) {
  const pattern = BUCKET_PATTERNS[f.granularity];
  const { where, values } = buildWhere(f, { branch: false, search: false });
  const { rows } = await pool.query(
    `SELECT t.branch_id,
            to_char(COALESCE(t.paid_at, t.transaction_at) AT TIME ZONE '${TZ}', '${pattern}') AS bucket,
            SUM(t.total_amount) AS total
      FROM transactions t
      WHERE ${where}
      GROUP BY t.branch_id, bucket`,
    values
  );
  return rows.map((r) => ({ branch_id: r.branch_id, bucket: r.bucket, total: money(r.total) }));
}

// End-of-day style report for the same filters as the list (search is ignored).
// Sales counts paid orders only; open bills are reported separately.
async function getReport(f) {
  const sales = buildWhere(f, { search: false });
  const open = buildWhere(f, { search: false, status: 'unpaid' });
  const voided = buildWhere(f, { search: false, status: 'voided' });

  // Current recipe cost per serving. Items without a recipe are missing from this CTE (cost counted as 0).
  const recipes = `WITH recipe AS (
      SELECT b.item_id, SUM(b.quantity_per_unit * ing.unit_cost) AS unit_cost
      FROM bill_of_materials b
      JOIN ingredients ing ON ing.ingredient_id = b.ingredient_id
      GROUP BY b.item_id
    )`;

  // Expenses follow the date range and branch, not the order type.
  const ev = [f.from, f.to];
  let expenseWhere = 'e.expense_date BETWEEN $1::date AND $2::date';
  if (f.branchId) {
    ev.push(f.branchId);
    expenseWhere += ` AND e.branch_id = $${ev.length}`;
  }

  const [totals, payments, types, items, unpaid, voidedRes, expenseByCategory, expenseRows] = await Promise.all([
    pool.query(
      `SELECT COUNT(*) AS count,
              COALESCE(SUM(t.total_amount), 0) AS net,
              COALESCE(SUM(COALESCE(t.subtotal_amount, t.total_amount)), 0) AS gross,
              COALESCE(SUM(t.pwd_discount), 0) AS pwd_discount,
              COALESCE(SUM(t.vat_amount), 0) AS vat_amount,
              COUNT(*) FILTER (WHERE t.pwd_discount > 0) AS pwd_orders
        FROM transactions t WHERE ${sales.where}`,
      sales.values
    ),
    pool.query(
      `SELECT t.payment_method, COUNT(*) AS count, COALESCE(SUM(t.total_amount), 0) AS amount
        FROM transactions t WHERE ${sales.where}
        GROUP BY t.payment_method ORDER BY amount DESC`,
      sales.values
    ),
    pool.query(
      `SELECT t.order_type, COUNT(*) AS count, COALESCE(SUM(t.total_amount), 0) AS amount
        FROM transactions t WHERE ${sales.where}
        GROUP BY t.order_type`,
      sales.values
    ),
    pool.query(
      `${recipes}
        SELECT ti.item_id, mi.item_name, mi.category,
              SUM(ti.quantity) AS qty,
              COALESCE(SUM(ti.subtotal), 0) AS amount,
              COALESCE(MAX(r.unit_cost), 0) * SUM(ti.quantity) AS cost,
              BOOL_OR(r.item_id IS NULL) AS no_recipe
        FROM transaction_items ti
        JOIN transactions t ON t.transaction_id = ti.transaction_id
        JOIN menu_items mi ON mi.item_id = ti.item_id
        LEFT JOIN recipe r ON r.item_id = ti.item_id
        WHERE ${sales.where}
        GROUP BY ti.item_id, mi.item_name, mi.category
        ORDER BY qty DESC, mi.item_name ASC`,
      sales.values
    ),
    pool.query(
      `SELECT COUNT(*) AS count, COALESCE(SUM(t.total_amount), 0) AS amount
        FROM transactions t WHERE ${open.where}`,
      open.values
    ),
    pool.query(
      `SELECT COUNT(*) AS count, COALESCE(SUM(t.total_amount), 0) AS amount
        FROM transactions t WHERE ${voided.where} AND t.merged_into IS NULL`,
      voided.values
    ),
    pool.query(
      `SELECT e.category, COUNT(*) AS count, COALESCE(SUM(e.amount), 0) AS amount
        FROM expenses e WHERE ${expenseWhere}
        GROUP BY e.category ORDER BY amount DESC`,
      ev
    ),
    pool.query(
      `SELECT e.description, e.category, e.amount,
              to_char(e.expense_date, 'YYYY-MM-DD') AS expense_date, b.branch_name
        FROM expenses e
        JOIN branches b ON b.branch_id = e.branch_id
        WHERE ${expenseWhere}
        ORDER BY e.expense_date DESC, e.created_at DESC
        LIMIT 100`,
      ev
    ),
  ]);

  const t = totals.rows[0];
  const gross = money(t.gross);
  const net = money(t.net);
  const pwdDiscount = money(t.pwd_discount);
  const count = Number(t.count);

  const itemRows = items.rows.map((r) => ({
    item_id: r.item_id,
    item_name: r.item_name,
    category: r.category,
    quantity: Number(r.qty),
    amount: money(r.amount),
    cost: money(r.cost),
    no_recipe: r.no_recipe,
  }));
  const cogs = money(itemRows.reduce((s, i) => s + i.cost, 0));
  const expenseTotal = money(expenseByCategory.rows.reduce((s, r) => s + Number(r.amount), 0));

  return {
    branch_id: f.branchId,
    generated_at: new Date().toISOString(),
    sales: {
      gross,
      item_discounts: Math.max(0, money(gross - net)),
      net,
      count,
      avg_order_value: count ? money(net / count) : 0,
      unpaid_count: Number(unpaid.rows[0].count),
      unpaid_amount: money(unpaid.rows[0].amount),
    },
    payments: payments.rows.map((r) => ({ method: r.payment_method, count: Number(r.count), amount: money(r.amount) })),
    order_types: types.rows.map((r) => ({ type: r.order_type, count: Number(r.count), amount: money(r.amount) })),
    adjustments: {
      pwd_discount: pwdDiscount,
      pwd_orders: Number(t.pwd_orders),
      vat_exemption: Math.max(0, money(gross - net - pwdDiscount)),
      voided: { count: Number(voidedRes.rows[0].count), amount: money(voidedRes.rows[0].amount) },
    },
    profit: {
      sales: net,
      cogs,
      gross_profit: money(net - cogs),
      expenses: expenseTotal,
      net_profit: money(net - cogs - expenseTotal),
      vat_included: money(t.vat_amount),
      items_without_recipe: itemRows.filter((i) => i.no_recipe).length,
    },
    expenses: {
      total: expenseTotal,
      count: expenseByCategory.rows.reduce((s, r) => s + Number(r.count), 0),
      by_category: expenseByCategory.rows.map((r) => ({ category: r.category, count: Number(r.count), amount: money(r.amount) })),
      rows: expenseRows.rows.map((r) => ({
        description: r.description,
        category: r.category,
        amount: money(r.amount),
        expense_date: r.expense_date,
        branch_name: r.branch_name,
      })),
    },
    items: itemRows,
  };
}

module.exports = { EXPORT_LIMIT, countRows, fetchRows, listTransactions, getSummary, getTrendRows, getReport };