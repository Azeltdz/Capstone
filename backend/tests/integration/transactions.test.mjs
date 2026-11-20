import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { api, auth, pool, resetDatabase, seed, rows, count, msg } from '../helpers/db.mjs';
import { requireSrc } from '../helpers/native.mjs';

const { manilaToday, shiftDate, dateRange } = requireSrc('utils/dates');

let s;
beforeEach(async () => {
  await resetDatabase();
  s = await seed(); // Branch A (Ana) and Branch B (Ben)
});
afterAll(() => pool.end());

const OWNER = () => s.tokens.owner;
const A = () => s.tokens.cashierA;
const B = () => s.tokens.cashierB;
const today = () => manilaToday();
const daysAgo = (n) => shiftDate(manilaToday(), -n);

const place = (token, body) => api().post('/api/orders').set(auth(token)).send(body);
const idOf = (res) => res.body.order.transaction_id;
const adobo = (quantity = 1) => ({ item_id: s.items.adobo, quantity });
const sample = (quantity = 1, extra = {}) => ({ item_id: s.items.sample, quantity, ...extra });
const tea = (quantity = 1) => ({ item_id: s.items.tea, quantity });
const takeOut = (items, extra = {}) => ({ order_type: 'take-out', payment_method: 'cash', items, ...extra });

const get = (path, qs = '', token = OWNER()) => api().get(`/api/transactions${path}${qs}`).set(auth(token));
const list = (qs = '') => get('', qs);
const summary = (qs = '') => get('/summary', qs);
const trend = (qs = '') => get('/trend', qs);
const report = (qs = '') => get('/report', qs);
// the CSV as raw bytes, so the byte-order mark can be checked
const exportRaw = (qs = '', token = OWNER()) =>
  api().get(`/api/transactions/export${qs}`).set(auth(token)).buffer(true).parse((res, cb) => {
    const chunks = [];
    res.on('data', (c) => chunks.push(c));
    res.on('end', () => cb(null, Buffer.concat(chunks)));
  });
const csvOf = (res) => res.body.toString('utf8').replace(/^\uFEFF/, '').trim().split('\r\n').map((l) => l.slice(1, -1).split('","'));
const cellOf = (table, rowIndex, header) => table[rowIndex][table[0].indexOf(header)];

// Put an order at a given Manila date and hour (and, if paid, make it paid at that moment).
const moveOrder = (id, date, hour = 12) =>
  pool.query(
    `UPDATE transactions
        SET transaction_at = (($1::date)::timestamp + make_interval(hours => $2::int)) AT TIME ZONE 'Asia/Manila',
            paid_at = CASE WHEN status = 'paid'
                        THEN (($1::date)::timestamp + make_interval(hours => $2::int)) AT TIME ZONE 'Asia/Manila' END
      WHERE transaction_id = $3`,
    [date, hour, id]
  );

// Five orders today: three paid (298 cash, 349 GCash with a PWD, 135 dine-in cash at Branch B),
// one open bill (149) and one voided order (149). Order numbers 1 to 5.
async function sampleSales() {
  const o1 = idOf(await place(A(), takeOut([adobo(2)], { customer_name: 'Maria Santos' })));
  const o2 = idOf(await place(A(), takeOut([adobo(1), sample(1, { pwd: true })], {
    payment_method: 'gcash', payment_reference: '1111111111111', pwd: { name: 'Juan Dela Cruz', id_number: 'PWD-1' },
  })));
  const o3 = idOf(await place(B(), {
    order_type: 'dine-in', payment_method: 'cash', table_id: s.tables.B1, guest_count: 2, customer_name: 'Marco Polo', items: [tea(3)],
  }));
  const o4 = idOf(await place(A(), { order_type: 'take-out', payment_status: 'unpaid', items: [adobo(1)] }));
  const o5 = idOf(await place(A(), { order_type: 'take-out', payment_status: 'unpaid', items: [adobo(1)] }));
  await api().patch(`/api/orders/${o5}/void`).set(auth(A())).send({ reason: 'Wrong order' });
  return { o1, o2, o3, o4, o5 };
}
// One cheap paid order on each of the given days ago.
async function ordersOnDays(daysList) {
  const ids = [];
  for (const n of daysList) {
    const id = idOf(await place(A(), takeOut([tea(1)])));
    await moveOrder(id, daysAgo(n), 12);
    ids.push(id);
  }
  return ids;
}

describe('only the owner may use the sales reports', () => {
  it('refuses cashiers and anyone not signed in, on every route', async () => {
    for (const path of ['', '/summary', '/trend', '/report', '/export']) {
      expect((await get(path, '', A())).status).toBe(403);
      expect((await api().get(`/api/transactions${path}`)).status).toBe(401);
    }
  });
});

describe('the transactions list', () => {
  it('lists paid orders only, newest first, with the order details', async () => {
    const { o1, o2, o3 } = await sampleSales();
    const res = await list();
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ total: 3, page: 1, page_count: 1, page_size: 25 });
    expect(res.body.rows.map((r) => r.transaction_id)).toEqual([o3, o2, o1]); // not the open bill, not the voided order

    expect(res.body.rows[0]).toMatchObject({
      branch_id: s.branchB, branch_name: 'Branch B', cashier_name: 'Ben Cashier', customer_name: 'Marco Polo', guest_count: 2,
      order_type: 'dine-in', table_number: 1, total_amount: 135, payment_method: 'cash', payment_status: 'paid',
    });
    expect(res.body.rows[1]).toMatchObject({ total_amount: 349, pwd_discount: 50, payment_method: 'gcash', vat_amount: 15.96 });
  });

  it('sorts by total, either way, and breaks ties by order number', async () => {
    await sampleSales();
    expect((await list('?sort=total&dir=asc')).body.rows.map((r) => r.total_amount)).toEqual([135, 298, 349]);
    expect((await list('?sort=total&dir=desc')).body.rows.map((r) => r.total_amount)).toEqual([349, 298, 135]);
    expect((await list('?dir=asc')).body.rows.map((r) => r.transaction_id)).toEqual([1, 2, 3]);
  });

  it('pages through the results, and a page past the end returns the last page', async () => {
    await sampleSales();
    const first = await list('?pageSize=2');
    expect(first.body).toMatchObject({ total: 3, page: 1, page_count: 2, page_size: 2 });
    expect(first.body.rows).toHaveLength(2);
    const past = await list('?pageSize=2&page=9');
    expect(past.body).toMatchObject({ page: 2, page_count: 2 });
    expect(past.body.rows).toHaveLength(1);
  });

  it('an empty result is an empty page, not an error', async () => {
    const res = await list();
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ rows: [], total: 0, page: 1, page_count: 1, page_size: 25 });
  });

  it('filters by branch and by order type', async () => {
    await sampleSales();
    expect((await list(`?branchId=${s.branchA}`)).body.total).toBe(2);
    expect((await list(`?branchId=${s.branchB}`)).body.total).toBe(1);
    expect((await list('?orderType=dine-in')).body.rows.map((r) => r.order_type)).toEqual(['dine-in']);
    expect((await list('?orderType=delivery')).body.total).toBe(0);
  });

  it('rejects filters that make no sense', async () => {
    for (const qs of ['?period=yearly', '?branchId=abc', '?branchId=0', '?orderType=drive-thru', '?sort=name', '?dir=up',
      '?page=0', '?page=100001', '?pageSize=0', '?pageSize=101', `?search=${'x'.repeat(101)}`]) {
      expect((await list(qs)).status, qs).toBe(400);
    }
  });
});

describe('searching the list', () => {
  it('finds orders by the first letters of the customer or the cashier', async () => {
    await sampleSales(); // customers: Maria Santos (order 1), Marco Polo (order 3). Cashiers: Ana, Ben.
    const names = async (q) => (await list(`?search=${encodeURIComponent(q)}`)).body.rows.map((r) => r.transaction_id).sort();
    expect(await names('mar')).toEqual([1, 3]);
    expect(await names('Maria')).toEqual([1]);
    expect(await names('ana')).toEqual([1, 2]);
    expect(await names('ben')).toEqual([3]);
    expect(await names('santos')).toEqual([]); // starts-with, not contains
  });

  it('finds an order by its number, however it is typed', async () => {
    await sampleSales();
    const ids = async (q) => (await list(`?search=${encodeURIComponent(q)}`)).body.rows.map((r) => r.transaction_id).sort();
    expect(await ids('TXN-0003')).toEqual([3]);
    expect(await ids('txn3')).toEqual([3]);
    expect(await ids('#2')).toEqual([2]);
    expect(await ids('3')).toEqual([3]);
    expect(await ids('0001')).toEqual([1]);
    expect(await ids('99')).toEqual([]);
  });

  it('treats an empty or half-typed prefix as no filter', async () => {
    await sampleSales();
    for (const q of ['', '   ', '#', 'txn', 'TXN-']) {
      expect((await list(`?search=${encodeURIComponent(q)}`)).body.total, q).toBe(3);
    }
  });

  it('never treats a typed % or _ as a wildcard', async () => {
    await sampleSales();
    expect((await list('?search=%25')).body.total).toBe(0);
    expect((await list('?search=_')).body.total).toBe(0);
  });
});

describe('periods and custom ranges (Manila days)', () => {
  it('counts the right days for each period', async () => {
    await ordersOnDays([0, 1, 10, 40, 100, 400]);
    const counts = {};
    for (const period of ['today', '7d', '30d', '3m', '6m', '12m', '24m']) {
      const res = await summary(`?period=${period}`);
      expect(res.status).toBe(200);
      expect(res.body.period).toBe(period);
      counts[period] = res.body.count;
    }
    expect(counts).toEqual({ today: 1, '7d': 2, '30d': 3, '3m': 4, '6m': 5, '12m': 5, '24m': 6 });
  });

  it('defaults to today and reports the dates it used', async () => {
    const res = await summary();
    expect(res.body).toMatchObject({ period: 'today', from: today(), to: today() });
    expect((await summary('?period=7d')).body).toMatchObject({ from: daysAgo(6), to: today() });
    expect((await summary('?period=30d')).body).toMatchObject({ from: daysAgo(29), to: today() });
  });

  it('counts an order by its Manila day: 23:00 yesterday is yesterday, midnight is today', async () => {
    const [late, early] = await ordersOnDays([1, 0]);
    await moveOrder(late, daysAgo(1), 23);
    await moveOrder(early, today(), 0);
    expect((await list()).body.rows.map((r) => r.transaction_id)).toEqual([early]);
    expect((await list(`?period=custom&from=${daysAgo(1)}&to=${daysAgo(1)}`)).body.rows.map((r) => r.transaction_id)).toEqual([late]);
  });

  it('accepts a custom range, inclusive at both ends', async () => {
    await ordersOnDays([0, 1, 10, 40]);
    const res = await summary(`?period=custom&from=${daysAgo(10)}&to=${daysAgo(1)}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ period: 'custom', from: daysAgo(10), to: daysAgo(1), count: 2 });
    expect((await summary(`?period=custom&from=${daysAgo(40)}&to=${daysAgo(40)}`)).body.count).toBe(1);
  });

  it('refuses a custom range that is incomplete, backwards, in the future, impossible or too long', async () => {
    const bad = async (qs) => (await summary(qs)).status;
    expect(await bad('?period=custom')).toBe(400);
    expect(await bad(`?period=custom&from=${daysAgo(5)}`)).toBe(400);
    expect(await bad('?period=custom&from=2026-02-30&to=2026-03-01')).toBe(400);
    expect(await bad(`?period=custom&from=${daysAgo(1)}&to=${daysAgo(5)}`)).toBe(400);
    expect(await bad(`?period=custom&from=${daysAgo(5)}&to=${shiftDate(today(), 1)}`)).toBe(400);
    expect(await bad(`?period=custom&from=${daysAgo(732)}&to=${today()}`)).toBe(400); // 733 days
    expect(await bad(`?period=custom&from=${daysAgo(731)}&to=${today()}`)).toBe(200); // exactly 732 days
    const future = await summary(`?period=custom&from=${daysAgo(5)}&to=${shiftDate(today(), 1)}`);
    expect(msg(future)).toMatch(/cannot be in the future/);
    expect(msg(await summary('?period=custom'))).toMatch(/valid from and to/);
  });
});

describe('the summary figures', () => {
  it('adds up paid sales only, by payment method, with the tax lines', async () => {
    await sampleSales();
    const res = await summary();
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      total_sales: 782, count: 3, avg_order_value: 260.67, // 298 + 349 + 135
      vatable_sales: 519.65, vat_amount: 62.35, vat_exempt_sales: 250, pwd_discount: 50, pwd_orders: 1,
    });
    expect(res.body.by_payment).toEqual([
      { method: 'cash', count: 2, amount: 433 },
      { method: 'gcash', count: 1, amount: 349 },
    ]);
  });

  it('reports open bills separately and never counts them, or voided orders, as sales', async () => {
    await sampleSales();
    const res = await summary();
    expect(res.body).toMatchObject({ unpaid_count: 1, unpaid_amount: 149 });
    expect(res.body.total_sales).toBe(782); // not 931, not 1080
  });

  it('follows the branch and order-type filters', async () => {
    await sampleSales();
    expect((await summary(`?branchId=${s.branchA}`)).body).toMatchObject({ total_sales: 647, count: 2, avg_order_value: 323.5, unpaid_count: 1 });
    expect((await summary(`?branchId=${s.branchB}`)).body).toMatchObject({ total_sales: 135, count: 1, unpaid_count: 0 });
    expect((await summary('?orderType=dine-in')).body).toMatchObject({ total_sales: 135, count: 1 });
    expect((await summary('?orderType=delivery')).body).toMatchObject({ total_sales: 0, count: 0, avg_order_value: 0, by_payment: [] });
  });

  it('shows zeros for a day with no sales', async () => {
    const res = await summary();
    expect(res.body).toMatchObject({
      total_sales: 0, count: 0, avg_order_value: 0, by_payment: [], vat_amount: 0, pwd_discount: 0, unpaid_count: 0, unpaid_amount: 0,
    });
  });

  it('covers every matching order, not just the visible page', async () => {
    await sampleSales();
    expect((await summary('?pageSize=1&page=1')).body.count).toBe(3);
  });
});

describe('the sales trend chart', () => {
  it('draws one bucket per day with a line per branch', async () => {
    const { o1, o2, o3 } = await sampleSales();
    await moveOrder(o1, daysAgo(1), 12); // Branch A: 298 yesterday
    void o2; void o3; // Branch A: 349 today, Branch B: 135 today
    const res = await trend('?period=7d');
    expect(res.status).toBe(200);
    expect(res.body.granularity).toBe('day');
    expect(res.body.buckets).toEqual(dateRange(daysAgo(6), today()));
    const [a, b] = res.body.branches;
    expect([a.branch_id, a.branch_name, b.branch_id, b.branch_name]).toEqual([s.branchA, 'Branch A', s.branchB, 'Branch B']);
    expect(a.values).toEqual([0, 0, 0, 0, 0, 298, 349]);
    expect(b.values).toEqual([0, 0, 0, 0, 0, 0, 135]);
  });

  it('draws one bucket per hour for today, from the first sale to the last', async () => {
    const { o1, o2, o3 } = await sampleSales();
    await moveOrder(o1, today(), 9);
    await moveOrder(o3, today(), 10);
    await moveOrder(o2, today(), 11);
    const res = await trend();
    expect(res.body.granularity).toBe('hour');
    expect(res.body.buckets).toEqual(['09', '10', '11']);
    expect(res.body.branches.find((b) => b.branch_id === s.branchA).values).toEqual([298, 0, 349]);
    expect(res.body.branches.find((b) => b.branch_id === s.branchB).values).toEqual([0, 135, 0]);
  });

  it('uses months for long periods, ending with this month', async () => {
    await sampleSales();
    const res = await trend('?period=12m');
    expect(res.body.granularity).toBe('month');
    expect(res.body.buckets.at(-1)).toBe(today().slice(0, 7));
    expect(res.body.branches.find((b) => b.branch_id === s.branchA).values.at(-1)).toBe(647);
  });

  it('picks the bucket size for a custom range from its length', async () => {
    await ordersOnDays([0]);
    const one = await trend(`?period=custom&from=${today()}&to=${today()}`);
    const ten = await trend(`?period=custom&from=${daysAgo(10)}&to=${today()}`);
    const long = await trend(`?period=custom&from=${daysAgo(200)}&to=${today()}`);
    expect([one.body.granularity, ten.body.granularity, long.body.granularity]).toEqual(['hour', 'day', 'month']);
    expect(ten.body.buckets).toHaveLength(11);
  });

  it('shows no buckets but still lists the branches when there are no sales', async () => {
    const res = await trend();
    expect(res.body.buckets).toEqual([]);
    expect(res.body.branches.map((b) => [b.branch_id, b.values])).toEqual([[s.branchA, []], [s.branchB, []]]);
  });

  it('ignores the branch filter (it compares branches), follows order type, and skips open bills', async () => {
    const { o1, o2, o3 } = await sampleSales();
    for (const id of [o1, o2, o3]) await moveOrder(id, today(), 10);
    const filtered = await trend(`?branchId=${s.branchA}`);
    expect(filtered.body.branches).toHaveLength(2); // both branches, in spite of the filter
    expect(filtered.body.branches.find((b) => b.branch_id === s.branchA).values).toEqual([647]); // 298 + 349, not the open bill
    const dineIn = await trend('?orderType=dine-in');
    expect(dineIn.body.branches.find((b) => b.branch_id === s.branchA).values).toEqual([0]);
    expect(dineIn.body.branches.find((b) => b.branch_id === s.branchB).values).toEqual([135]);
  });

  it('hides a closed branch unless it had sales', async () => {
    const { rows: [quiet] } = await pool.query(`INSERT INTO branches (branch_name, is_active) VALUES ('Quiet Closed', false) RETURNING branch_id`);
    const { rows: [busy] } = await pool.query(`INSERT INTO branches (branch_name) VALUES ('Busy Closed') RETURNING branch_id`);
    expect((await place(OWNER(), takeOut([tea(2)], { branch_id: busy.branch_id }))).status).toBe(201);
    await pool.query('UPDATE branches SET is_active = false WHERE branch_id = $1', [busy.branch_id]);

    const names = (await trend()).body.branches.map((b) => b.branch_name);
    expect(names).toContain('Busy Closed');
    expect(names).not.toContain('Quiet Closed');
    expect(quiet.branch_id).toBeGreaterThan(0);
  });
});

describe('the CSV export', () => {
  it('sends a UTF-8 file with a byte-order mark and Windows line endings, named by its dates', async () => {
    await sampleSales();
    const res = await exportRaw();
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/^text\/csv; charset=utf-8/);
    expect(res.headers['content-disposition']).toBe(`attachment; filename="transactions-${today()}_to_${today()}.csv"`);
    expect(res.body.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf]))).toBe(true);
    const text = res.body.toString('utf8');
    expect(text.endsWith('\r\n')).toBe(true);
    expect(text.split('\r\n').length).toBe(5); // header + 3 orders + the empty piece after the final line break
  });

  it('has the sales columns, with money to 2 decimals, for paid orders only', async () => {
    const { o1, o2, o3 } = await sampleSales();
    await moveOrder(o1, today(), 9); // fixed times, so the newest-first order does not depend on the time of day
    await moveOrder(o2, today(), 11);
    await moveOrder(o3, today(), 12);
    const table = csvOf(await exportRaw());
    for (const h of ['Order #', 'Date', 'Time', 'Branch', 'Cashier', 'Order type', 'Table', 'Guests', 'Payment', 'Total (PHP)',
      'VATable sales', 'VAT 12%', 'VAT-exempt sales', 'PWD discount']) {
      expect(table[0]).toContain(h);
    }
    expect(table).toHaveLength(4); // header + 3 paid orders
    const row = (id) => table.findIndex((r, i) => i > 0 && r[0] === `TXN-${String(id).padStart(4, '0')}`);
    expect(row(o3)).toBe(1); // newest first
    expect(cellOf(table, row(o3), 'Order type')).toBe('dine-in');
    expect(cellOf(table, row(o3), 'Table')).toBe('1');
    expect(cellOf(table, row(o3), 'Guests')).toBe('2');
    expect(cellOf(table, row(o3), 'Total (PHP)')).toBe('135.00');
    expect(cellOf(table, row(o2), 'Payment')).toBe('gcash') ;
    expect(cellOf(table, row(o2), 'PWD discount')).toBe('50.00');
    expect(cellOf(table, row(o2), 'VAT-exempt sales')).toBe('250.00');
    expect(cellOf(table, row(o2), 'VATable sales')).toBe('133.04');
    expect(cellOf(table, row(o2), 'VAT 12%')).toBe('15.96');
    expect(cellOf(table, row(o1), 'Date')).toBe(today());
    expect(cellOf(table, row(o1), 'Time')).toBe('09:00'); // Manila time
    expect(cellOf(table, row(o1), 'Branch')).toBe('Branch A');
    expect(cellOf(table, row(o1), 'Cashier')).toBe('Ana Cashier');
  });

  it('follows the same filters and search as the list', async () => {
    await sampleSales();
    expect(csvOf(await exportRaw(`?branchId=${s.branchA}`))).toHaveLength(3);
    expect(csvOf(await exportRaw('?orderType=dine-in'))).toHaveLength(2);
    expect(csvOf(await exportRaw('?search=TXN-0003'))).toHaveLength(2);
    expect(csvOf(await exportRaw('?sort=total&dir=asc')).slice(1).map((r) => r[0])).toEqual(['TXN-0003', 'TXN-0001', 'TXN-0002']);
  });

  it('keeps delivery phone numbers and addresses out of the file', async () => {
    const res = await place(A(), {
      order_type: 'delivery', payment_method: 'cash', items: [adobo()],
      delivery: {
        fulfilment: 'delivery', phone: '09171234567', email: 'secret@example.com', province: 'Rizal',
        city_municipality: 'Antipolo City', barangay: 'San Roque', street: '12 Hidden Street', zip_code: '1870',
        delivery_fee: 50, requested_at: new Date(Date.now() + 7200_000).toISOString(),
      },
    });
    expect(res.status).toBe(201);
    const text = (await exportRaw()).body.toString('utf8');
    for (const secret of ['09171234567', 'secret@example.com', '12 Hidden Street', 'San Roque', '1870']) {
      expect(text).not.toContain(secret);
    }
    expect(text).toContain('"delivery"');
  });

  it('defuses spreadsheet formulas in text cells', async () => {
    await place(A(), takeOut([tea()]));
    await pool.query(`UPDATE branches SET branch_name = '=SUM(1+1)' WHERE branch_id = $1`, [s.branchA]);
    const table = csvOf(await exportRaw());
    expect(cellOf(table, 1, 'Branch')).toBe("'=SUM(1+1)");
  });

  it('refuses to export more than 50,000 rows, and says to narrow the search', async () => {
    await pool.query(
      `INSERT INTO transactions (branch_id, cashier_id, order_type, total_amount, payment_method)
       SELECT $1::int, $2::int, 'take-out', 10, 'cash' FROM generate_series(1, 50001)`,
      [s.branchA, s.users.cashierA]
    );
    const res = await api().get('/api/transactions/export').set(auth(OWNER()));
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/Too many rows to export/);
    expect(res.body.message).toMatch(/Narrow the period or branch/);
    expect((await list()).body.total).toBe(50001); // the list itself still works
  });
});

describe('the sales report', () => {
  async function reportData() {
    const ids = await sampleSales();
    const add = (token, body) => api().post('/api/expenses').set(auth(token)).send(body);
    await add(A(), { description: 'Teacups', category: 'packaging', amount: 100 });
    await add(B(), { description: 'Gas', category: 'utilities', amount: 50 });
    await add(A(), { description: 'Old repair', category: 'maintenance', amount: 999, expense_date: daysAgo(10) });
    return ids;
  }

  it('summarises a day: sales, payments, order types, discounts, cost, expenses and profit', async () => {
    await reportData();
    const res = await report();
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ period: 'today', from: today(), to: today(), branch_id: null });
    expect(Math.abs(Date.now() - Date.parse(res.body.generated_at))).toBeLessThan(60_000);

    expect(res.body.sales).toEqual({
      gross: 862, item_discounts: 80, net: 782, count: 3, avg_order_value: 260.67, unpaid_count: 1, unpaid_amount: 149,
    });
    expect(res.body.payments).toEqual([{ method: 'cash', count: 2, amount: 433 }, { method: 'gcash', count: 1, amount: 349 }]);
    expect(res.body.order_types).toEqual(expect.arrayContaining([
      { type: 'take-out', count: 2, amount: 647 }, { type: 'dine-in', count: 1, amount: 135 },
    ]));
    expect(res.body.order_types).toHaveLength(2);
    expect(res.body.adjustments).toEqual({
      pwd_discount: 50, pwd_orders: 1, vat_exemption: 30, voided: { count: 1, amount: 149 }, // 862 - 782 - 50
    });
    expect(res.body.profit).toEqual({
      sales: 782, cogs: 143.1, gross_profit: 638.9, expenses: 150, net_profit: 488.9, vat_included: 62.35, items_without_recipe: 2,
    });
  });

  it('lists each dish sold with its cost from the current recipe', async () => {
    await reportData();
    const items = (await report()).body.items;
    expect(items.map((i) => i.item_name)).toEqual(['Chicken Adobo', 'Iced Tea', 'Sample Dish']);
    expect(items[0]).toMatchObject({ quantity: 3, amount: 447, cost: 143.1, no_recipe: false }); // 3 x (0.25 kg x 180 + 0.03 L x 90)
    expect(items[1]).toMatchObject({ quantity: 3, amount: 135, cost: 0, no_recipe: true });
    expect(items[2]).toMatchObject({ quantity: 1, amount: 280, cost: 0, no_recipe: true });
  });

  it('lists the expenses of the period by category and one by one', async () => {
    await reportData();
    const { expenses } = (await report()).body;
    expect(expenses).toMatchObject({ total: 150, count: 2 });
    expect(expenses.by_category).toEqual([{ category: 'packaging', count: 1, amount: 100 }, { category: 'utilities', count: 1, amount: 50 }]);
    expect(expenses.rows.map((r) => [r.description, r.amount, r.expense_date, r.branch_name])).toEqual([
      ['Gas', 50, today(), 'Branch B'], ['Teacups', 100, today(), 'Branch A'],
    ]);
    const month = (await report('?period=30d')).body.expenses; // now includes the repair from 10 days ago
    expect(month).toMatchObject({ total: 1149, count: 3 });
  });

  it('follows the branch filter, for sales and expenses alike', async () => {
    await reportData();
    const res = await report(`?branchId=${s.branchA}`);
    expect(res.body.branch_id).toBe(s.branchA);
    expect(res.body.sales).toMatchObject({ gross: 727, net: 647, count: 2, unpaid_count: 1 });
    expect(res.body.profit).toMatchObject({ expenses: 100, cogs: 143.1, net_profit: 403.9 }); // 647 - 143.1 - 100
    expect(res.body.items.map((i) => i.item_name)).toEqual(['Chicken Adobo', 'Sample Dish']);
  });

  it('follows the order type for sales, but expenses do not depend on it', async () => {
    await reportData();
    const res = await report('?orderType=dine-in');
    expect(res.body.sales).toMatchObject({ net: 135, count: 1, unpaid_count: 0 });
    expect(res.body.adjustments.voided).toEqual({ count: 0, amount: 0 });
    expect(res.body.expenses.total).toBe(150);
  });

  it('ignores the search box', async () => {
    await reportData();
    const res = await report('?search=Maria');
    expect(res.body.sales.count).toBe(3);
  });

  it('does not count a combined order as voided', async () => {
    const unpaid = (table) => place(A(), { order_type: 'dine-in', payment_status: 'unpaid', table_id: table, guest_count: 1, items: [adobo()] });
    const first = idOf(await unpaid(s.tables.A1));
    const second = idOf(await unpaid(s.tables.A2));
    const mistake = idOf(await place(A(), { order_type: 'take-out', payment_status: 'unpaid', items: [adobo()] }));
    await api().patch(`/api/orders/${mistake}/void`).set(auth(A())).send({ reason: 'Wrong order' });
    await api().post('/api/orders/combine').set(auth(A())).send({ main_id: first, other_ids: [second] });

    const res = await report();
    expect(res.body.adjustments.voided).toEqual({ count: 1, amount: 149 }); // only the mistake, not the merged order
    expect(res.body.sales.unpaid_count).toBe(1); // the combined bill is one open bill
  });

  it('is empty but valid on a quiet day', async () => {
    const res = await report();
    expect(res.status).toBe(200);
    expect(res.body.sales).toMatchObject({ gross: 0, net: 0, count: 0, avg_order_value: 0 });
    expect(res.body.items).toEqual([]);
    expect(res.body.profit).toMatchObject({ cogs: 0, net_profit: 0, items_without_recipe: 0 });
  });
});

// These fail today. Each passes after the fix described with this file.
describe('known gaps: each fails until its fix is applied', () => {
  it('answers 400 for a branch id too large for the database', async () => {
    for (const path of ['', '/summary', '/trend', '/report', '/export']) {
      expect((await get(path, '?branchId=3000000000')).status, path).toBe(400);
    }
  });

  it('counts a bill in the day it was paid, not the day it was placed (workflow v5, section 4.6)', async () => {
    const id = idOf(await place(A(), { order_type: 'take-out', payment_status: 'unpaid', items: [tea(1)] }));
    await moveOrder(id, daysAgo(1), 12); // placed yesterday
    expect((await api().patch(`/api/orders/${id}/payment`).set(auth(A())).send({ payment_method: 'cash' })).status).toBe(200); // paid now
    expect((await summary()).body.count).toBe(1); // today's sales
    expect((await summary(`?period=custom&from=${daysAgo(1)}&to=${daysAgo(1)}`)).body.count).toBe(0); // not yesterday's
    expect(await count('transactions', `status = 'paid'`)).toBe(1);
    expect((await rows('SELECT paid_at FROM transactions'))[0].paid_at).not.toBeNull();
  });
});