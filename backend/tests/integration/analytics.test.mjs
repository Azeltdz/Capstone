import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { api, auth, pool, resetDatabase, seed, rows, count, msg, setStock } from '../helpers/db.mjs';
import { requireSrc } from '../helpers/native.mjs';

// The AI is OFF in this file (env.mjs). The AI endpoint itself is tested in insights.test.mjs.
const { manilaToday, shiftDate } = requireSrc('utils/dates');
const analytics = requireSrc('services/analyticsService');

let s;
afterAll(() => pool.end());
beforeEach(async () => {
  await resetDatabase();
  s = await seed();
});

// ---------- helpers ----------
const day = (n) => shiftDate(manilaToday(), -n); // n days ago, Manila calendar
const get = (path, token = s.tokens.owner) => api().get(`/api/analytics${path}`).set(auth(token));
const ok = async (path) => {
  const res = await get(path);
  expect(res.status, msg(res)).toBe(200);
  return res.body;
};

// One sale, put on a Manila day and clock time. lines = [[itemId, quantity], ...].
// Rows are inserted already completed, so the stock trigger does not run and stock stays as seeded.
async function addSale({ branch, daysAgo = 1, time = '12:00', status = 'paid', lines = [], total = 100, type = 'dine-in', vat = 0, pwd = 0 }) {
  const cashier = branch === s.branchA ? s.users.cashierA : s.users.cashierB;
  const { rows: [t] } = await pool.query(
    `INSERT INTO transactions (branch_id, cashier_id, order_type, status, order_status, total_amount, vat_amount, pwd_discount, transaction_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, ($9::date + $10::time) AT TIME ZONE 'Asia/Manila')
     RETURNING transaction_id`,
    [branch, cashier, type, status, status === 'voided' ? 'voided' : 'completed', total, vat, pwd, day(daysAgo), time]
  );
  for (const [item, qty] of lines) {
    await pool.query(
      `INSERT INTO transaction_items (transaction_id, item_id, quantity, unit_price, subtotal) VALUES ($1, $2, $3, 10, $4)`,
      [t.transaction_id, item, qty, qty * 10]
    );
  }
  return t.transaction_id;
}

// One sale a day of one item. qtys runs oldest to newest, so the last number is YESTERDAY. A 0 means no sale that day.
async function sellDaily(branch, item, qtys, status = 'paid') {
  for (let i = 0; i < qtys.length; i += 1) {
    if (qtys[i] > 0) await addSale({ branch, daysAgo: qtys.length - i, status, lines: [[item, qtys[i]]] });
  }
}

// `n` orders on one day, with no items. 00:00:01 is always earlier than "now", so the same-time-of-day pace check counts them.
const addOrders = (branch, daysAgo, n, status = 'paid', time = '00:00:01') =>
  pool.query(
    `INSERT INTO transactions (branch_id, cashier_id, order_type, status, total_amount, transaction_at)
     SELECT $1::int, $2::int, 'dine-in', $3::text, 100, ($4::date + $5::time) AT TIME ZONE 'Asia/Manila'
     FROM generate_series(1, $6::int)`,
    [branch, branch === s.branchA ? s.users.cashierA : s.users.cashierB, status, day(daysAgo), time, n]
  );

// Branch `branch` gets `perDay` orders on each of the last 7 days (baseline = perDay) and `todayCount` orders today.
async function paceFor(branch, perDay, todayCount) {
  for (let d = 1; d <= 7; d += 1) await addOrders(branch, d, perDay);
  if (todayCount > 0) await addOrders(branch, 0, todayCount);
}

const setSettings = (obj) =>
  pool.query(
    `INSERT INTO system_settings (setting_key, setting_value, updated_at)
     SELECT k, v, NOW() FROM jsonb_each_text($1::jsonb) AS t(k, v)
     ON CONFLICT (setting_key) DO UPDATE SET setting_value = EXCLUDED.setting_value`,
    [JSON.stringify(obj)]
  );

// Chicken Adobo sells 24 a day at Branch A: 6 kg of chicken a day. 6 kg on hand.
// The other branch's stock is zeroed so it has nothing to spare for a transfer.
async function chickenShortage() {
  await sellDaily(s.branchA, s.items.adobo, Array(7).fill(24));
  await setStock(s.inv.chickenA, 6);
  await setStock(s.inv.chickenB, 0);
  await setStock(s.inv.soyB, 0);
}

const names = (list) => list.map((x) => x.item_name).sort();

// ---------- who may ask ----------
const ENDPOINTS = [
  ['get', '/trends'], ['get', '/procurement'], ['get', '/allocation'], ['get', '/branch-anomalies'],
  ['get', '/food-costing'], ['get', '/dashboard'], ['get', '/branch-comparison'], ['get', '/insights'],
  ['post', '/forecasts/refresh'],
];

describe('who may ask', () => {
  it.each(ENDPOINTS)('%s %s needs a sign-in and is closed to cashier and kitchen', async (method, path) => {
    const call = (token) => {
      const req = api()[method](`/api/analytics${path}`);
      return token ? req.set(auth(token)) : req;
    };
    expect((await call()).status).toBe(401);
    expect((await call(s.tokens.cashierA)).status).toBe(403);
    expect((await call(s.tokens.kitchenA)).status).toBe(403);
    expect(await count('ai_forecasts')).toBe(0);
  });

  it.each(ENDPOINTS.filter(([m, p]) => m === 'get' && p !== '/insights'))(
    'the owner can open %s %s on a database with no sales yet', async (_m, path) => {
      const res = await get(path);
      expect(res.status, msg(res)).toBe(200);
    }
  );
});

describe('?branchId= on trends and procurement', () => {
  it.each(['/trends', '/procurement'])('%s refuses a bad branch and an unknown branch', async (path) => {
    for (const bad of ['abc', '0', '-1', '1.5']) {
      const res = await get(`${path}?branchId=${bad}`);
      expect(res.status, `branchId=${bad}`).toBe(400);
      expect(msg(res)).toMatch(/positive whole number/);
    }
    const missing = await get(`${path}?branchId=99999`);
    expect(missing.status).toBe(404);
    expect(msg(missing)).toMatch(/Branch not found/);
  });

  it.each(['/trends', '/procurement'])('%s treats nothing, an empty value and "all" as every branch', async (path) => {
    for (const qs of ['', '?branchId=', '?branchId=all', `?branchId=${s.branchA}`]) {
      expect((await get(`${path}${qs}`)).status, qs).toBe(200);
    }
  });
});

// ---------- trends ----------
describe('GET /trends', () => {
  it('on a new database: no days of data, no items, and every menu item that can be sold is listed as unsold', async () => {
    const body = await ok('/trends');
    expect(body.scope).toEqual({
      branch_id: null, window_days: 7, trend_threshold: 10, days_of_data: 0, period_start: null, period_end: null,
    });
    expect(body.items).toEqual([]);
    expect(names(body.unsold_items)).toEqual(['Chicken Adobo', 'Iced Tea', 'Sample Dish']); // the hidden item is not listed
  });

  it('calls a rising dish "increasing", with the averages, the daily series and the advice text', async () => {
    await sellDaily(s.branchA, s.items.adobo, [2, 2, 2, 2, 4, 4, 4]);
    const body = await ok('/trends');
    expect(body.scope).toMatchObject({ days_of_data: 7, period_start: day(7), period_end: day(1) });
    expect(body.items).toHaveLength(1);
    expect(body.items[0]).toMatchObject({
      item_id: s.items.adobo, item_name: 'Chicken Adobo', category: 'Main',
      moving_average: 2.86, recent_average: 4, earlier_average: 2, percent_change: 100, trend: 'increasing', rank: 1,
      recommendation: 'Demand is up 100% compared with earlier in the period. Check ingredient stock.',
    });
    expect(body.items[0].series).toHaveLength(7);
    expect(body.items[0].series[0]).toEqual({ date: day(7), quantity: 2 });
    expect(body.items[0].series[6]).toEqual({ date: day(1), quantity: 4 });
    expect(names(body.unsold_items)).toEqual(['Iced Tea', 'Sample Dish']);
  });

  it('calls a falling dish "decreasing", a flat one "stable", and ranks by moving average', async () => {
    await sellDaily(s.branchA, s.items.adobo, [4, 4, 4, 4, 2, 2, 2]);
    await sellDaily(s.branchA, s.items.tea, [3, 3, 3, 3, 3, 3, 3]);
    const { items } = await ok('/trends');
    expect(items.map((i) => [i.item_name, i.trend, i.rank])).toEqual([
      ['Chicken Adobo', 'decreasing', 1], // average 3.14
      ['Iced Tea', 'stable', 2],          // average 3
    ]);
    expect(items[0]).toMatchObject({
      percent_change: -50,
      recommendation: 'Demand is down 50% compared with earlier in the period. Consider smaller ingredient orders.',
    });
    expect(items[1].recommendation).toBe('Demand is steady. Keep current stock levels.');
  });

  it('gives no trend until there are 4 days of history', async () => {
    await sellDaily(s.branchA, s.items.adobo, [3, 3, 3]);
    const body = await ok('/trends');
    expect(body.scope.days_of_data).toBe(3);
    expect(body.items[0]).toMatchObject({
      trend: 'insufficient_data', percent_change: null, recent_average: null, earlier_average: null, moving_average: 3,
      recommendation: 'Not enough sales history yet. A trend needs at least 4 days.',
    });
  });

  it('gives a trend at exactly 4 days', async () => {
    await sellDaily(s.branchA, s.items.adobo, [2, 2, 3, 3]);
    const body = await ok('/trends');
    expect(body.scope.days_of_data).toBe(4);
    expect(body.items[0]).toMatchObject({ trend: 'increasing', percent_change: 50, moving_average: 2.5 });
  });

  it('counts a day with no sales as zero', async () => {
    await sellDaily(s.branchA, s.items.adobo, [4, 0, 0, 4, 0, 4, 4]);
    const [item] = (await ok('/trends')).items;
    expect(item.series.map((p) => p.quantity)).toEqual([4, 0, 0, 4, 0, 4, 4]);
    expect(item.moving_average).toBe(2.29);
  });

  it('counts unpaid orders as demand, and leaves out voided orders and today\'s unfinished day', async () => {
    await sellDaily(s.branchA, s.items.adobo, [2, 2, 2, 2, 4, 4, 4]);
    await addSale({ branch: s.branchA, daysAgo: 1, status: 'unpaid', lines: [[s.items.adobo, 1]] });
    await addSale({ branch: s.branchA, daysAgo: 1, status: 'voided', lines: [[s.items.adobo, 30]] });
    await addSale({ branch: s.branchA, daysAgo: 0, time: '00:00:01', lines: [[s.items.adobo, 50]] });
    const body = await ok('/trends');
    expect(body.scope.period_end).toBe(day(1));
    expect(body.items[0].series.map((p) => p.quantity)).toEqual([2, 2, 2, 2, 4, 4, 5]); // 4 paid + 1 unpaid yesterday
  });

  it('can show one branch or all of them added together', async () => {
    await sellDaily(s.branchA, s.items.adobo, Array(7).fill(2));
    await sellDaily(s.branchB, s.items.adobo, Array(7).fill(3));
    expect((await ok('/trends')).items[0].moving_average).toBe(5);
    expect((await ok('/trends?branchId=all')).items[0].moving_average).toBe(5);

    const a = await ok(`/trends?branchId=${s.branchA}`);
    expect(a.scope.branch_id).toBe(s.branchA);
    expect(a.items[0].moving_average).toBe(2);
    expect((await ok(`/trends?branchId=${s.branchB}`)).items[0].moving_average).toBe(3);
  });

  it('leaves out the sales of a closed (inactive) branch', async () => {
    await sellDaily(s.branchA, s.items.adobo, Array(7).fill(2));
    await sellDaily(s.branchB, s.items.adobo, Array(7).fill(3));
    await pool.query('UPDATE branches SET is_active = false WHERE branch_id = $1', [s.branchB]);
    expect((await ok('/trends')).items[0].moving_average).toBe(2);
  });

  it('follows the trend threshold in Settings', async () => {
    await sellDaily(s.branchA, s.items.adobo, [2, 2, 2, 2, 3, 3, 3]); // +50%
    expect((await ok('/trends')).items[0].trend).toBe('increasing');

    await setSettings({ trend_threshold: '60' });
    const body = await ok('/trends');
    expect(body.scope.trend_threshold).toBe(60);
    expect(body.items[0].trend).toBe('stable');
  });

  it('follows the moving average window in Settings', async () => {
    await sellDaily(s.branchA, s.items.adobo, Array(7).fill(2));
    await setSettings({ moving_average_window: '5' });
    const body = await ok('/trends');
    expect(body.scope).toMatchObject({ window_days: 5, days_of_data: 5, period_start: day(5), period_end: day(1) });
    expect(body.items[0].series).toHaveLength(5);
  });
});

// ---------- procurement ----------
describe('GET /procurement: demand x (lead time + safety stock) - stock', () => {
  it('with no sales: the rules in use and an empty list', async () => {
    expect(await ok('/procurement')).toEqual({ lead_time_days: 2, safety_stock_days: 1, horizon_days: 3, items: [] });
  });

  it('gives the workflow example: 6 kg a day x 3 days - 6 kg on hand = 12.0 kg, urgent', async () => {
    await chickenShortage();
    const body = await ok('/procurement');
    expect(body).toMatchObject({ lead_time_days: 2, safety_stock_days: 1, horizon_days: 3 });
    expect(body.items).toHaveLength(2);

    expect(body.items[0]).toMatchObject({
      branch_id: s.branchA, branch_name: 'Branch A',
      ingredient_id: s.ingredients.chicken, ingredient_name: 'Chicken Thigh', unit: 'kg',
      on_hand: 6, daily_demand: 6, reorder_qty: 12, days_of_cover: 1, urgent: true, used_by: ['Chicken Adobo'],
    });
    // Soy sauce: 24 x 0.03 = 0.72 L a day x 3 = 2.16, minus 2 on hand = 0.16. Not urgent: 2.8 days of cover is more than the 2 day lead time.
    expect(body.items[1]).toMatchObject({
      ingredient_name: 'Soy Sauce', unit: 'L', on_hand: 2, daily_demand: 0.72, reorder_qty: 0.16, days_of_cover: 2.8, urgent: false,
    });
  });

  it('with nothing to spare at the other branch, the whole amount is an order (depends on utils/transfers.js)', async () => {
    await chickenShortage();
    const [chicken] = (await ok('/procurement')).items;
    expect(chicken).toMatchObject({ transfer_qty: 0, order_qty: 12, transfer_from: [] });
  });

  it('lists nothing when stock already covers the lead time plus safety days', async () => {
    await chickenShortage();
    await setStock(s.inv.chickenA, 18); // exactly 3 days of cover
    await setStock(s.inv.soyA, 5);
    expect((await ok('/procurement')).items).toEqual([]);
  });

  it('follows the lead time and safety stock in Settings', async () => {
    await sellDaily(s.branchA, s.items.adobo, Array(7).fill(4)); // 1 kg of chicken a day
    await setStock(s.inv.chickenA, 1);
    await setSettings({ lead_time_days: '5', safety_stock_days: '2' });
    const body = await ok('/procurement');
    expect(body).toMatchObject({ lead_time_days: 5, safety_stock_days: 2, horizon_days: 7 });
    expect(body.items).toHaveLength(1);
    expect(body.items[0]).toMatchObject({ ingredient_name: 'Chicken Thigh', reorder_qty: 6, days_of_cover: 1, urgent: true });
  });

  it('counts unpaid orders as demand', async () => {
    await sellDaily(s.branchA, s.items.adobo, Array(7).fill(24), 'unpaid');
    await setStock(s.inv.chickenA, 6);
    const chicken = (await ok('/procurement')).items.find((i) => i.ingredient_name === 'Chicken Thigh');
    expect(chicken.reorder_qty).toBe(12);
  });

  it('works out each branch from its own sales and its own stock, and can be limited to one branch', async () => {
    await sellDaily(s.branchA, s.items.adobo, Array(7).fill(24)); // 6 kg a day
    await sellDaily(s.branchB, s.items.adobo, Array(7).fill(12)); // 3 kg a day
    await setStock(s.inv.chickenA, 6);
    await setStock(s.inv.chickenB, 6);

    const chickenRows = (list) => list.items.filter((i) => i.ingredient_name === 'Chicken Thigh');
    const all = chickenRows(await ok('/procurement'));
    expect(all.map((r) => [r.branch_id, r.reorder_qty]).sort()).toEqual([[s.branchA, 12], [s.branchB, 3]].sort());

    const onlyB = await ok(`/procurement?branchId=${s.branchB}`);
    expect(onlyB.items.every((i) => i.branch_id === s.branchB)).toBe(true);
    expect(chickenRows(onlyB)).toHaveLength(1);
    expect(chickenRows(onlyB)[0]).toMatchObject({ reorder_qty: 3, days_of_cover: 2, urgent: false });
  });

  it('a branch with no sales has nothing to buy', async () => {
    await chickenShortage();
    expect((await ok(`/procurement?branchId=${s.branchB}`)).items).toEqual([]);
  });
});

describe('GET /allocation', () => {
  it('reports the days it plans for, from Settings', async () => {
    expect((await ok('/allocation')).horizon_days).toBe(3);
    await setSettings({ lead_time_days: '5', safety_stock_days: '2' });
    expect((await ok('/allocation')).horizon_days).toBe(7);
  });
});

// ---------- branch pace ----------
describe('GET /branch-anomalies: orders so far today against the usual pace', () => {
  it('flags the slow branch and lists it first', async () => {
    await paceFor(s.branchA, 4, 4); // on pace
    await paceFor(s.branchB, 5, 1); // usual 5, only 1 so far
    const body = await ok('/branch-anomalies');
    expect(body).toMatchObject({ anomaly_threshold: 20, window_days: 7 });
    expect(body.branches).toEqual([
      { branch_id: s.branchB, branch_name: 'Branch B', expected: 5, actual: 1, percent_below: 80, flagged: true, enough_history: true },
      { branch_id: s.branchA, branch_name: 'Branch A', expected: 4, actual: 4, percent_below: 0, flagged: false, enough_history: true },
    ]);
  });

  it('flags at exactly 20% below, but not 0% below', async () => {
    await paceFor(s.branchA, 5, 4); // exactly 20% below
    await paceFor(s.branchB, 5, 5);
    const { branches } = await ok('/branch-anomalies');
    expect(branches.find((b) => b.branch_id === s.branchA)).toMatchObject({ percent_below: 20, flagged: true });
    expect(branches.find((b) => b.branch_id === s.branchB)).toMatchObject({ percent_below: 0, flagged: false });
  });

  it('never flags a branch whose usual pace is under 3 orders', async () => {
    for (let d = 1; d <= 7; d += 1) await addOrders(s.branchA, d, d <= 6 ? 3 : 2); // 20 orders in 7 days = 2.9
    for (let d = 1; d <= 7; d += 1) await addOrders(s.branchB, d, 3); // 21 orders in 7 days = 3.0
    const { branches } = await ok('/branch-anomalies');
    expect(branches.find((b) => b.branch_id === s.branchA)).toMatchObject({
      expected: 2.9, actual: 0, flagged: false, percent_below: 0, enough_history: false,
    });
    expect(branches.find((b) => b.branch_id === s.branchB)).toMatchObject({
      expected: 3, actual: 0, flagged: true, percent_below: 100, enough_history: true,
    });
  });

  it('counts unpaid orders and ignores voided ones', async () => {
    await paceFor(s.branchA, 4, 1);
    await addOrders(s.branchA, 0, 1, 'unpaid');
    await addOrders(s.branchA, 0, 3, 'voided');
    const a = (await ok('/branch-anomalies')).branches.find((b) => b.branch_id === s.branchA);
    expect(a.actual).toBe(2);
  });

  it('compares with yesterday only up to the same time of day', async () => {
    await paceFor(s.branchA, 4, 0);
    for (let d = 1; d <= 7; d += 1) await addOrders(s.branchA, d, 10, 'paid', '23:59:59'); // later than now, so not counted
    const a = (await ok('/branch-anomalies')).branches.find((b) => b.branch_id === s.branchA);
    expect(a.expected).toBe(4);
  });

  it('follows the pace flag and the window in Settings', async () => {
    await paceFor(s.branchA, 4, 2); // 50% below
    await setSettings({ anomaly_threshold: '60' });
    const body = await ok('/branch-anomalies');
    expect(body.anomaly_threshold).toBe(60);
    expect(body.branches.find((b) => b.branch_id === s.branchA)).toMatchObject({ percent_below: 50, flagged: false });
  });

  it('uses only the days inside the moving average window', async () => {
    for (let d = 1; d <= 3; d += 1) await addOrders(s.branchA, d, 6);
    for (let d = 4; d <= 7; d += 1) await addOrders(s.branchA, d, 30); // outside a 3 day window
    await setSettings({ moving_average_window: '3' });
    const body = await ok('/branch-anomalies');
    expect(body.window_days).toBe(3);
    expect(body.branches.find((b) => b.branch_id === s.branchA).expected).toBe(6);
  });

  it('leaves out a closed (inactive) branch', async () => {
    await pool.query('UPDATE branches SET is_active = false WHERE branch_id = $1', [s.branchB]);
    const { branches } = await ok('/branch-anomalies');
    expect(branches.map((b) => b.branch_id)).toEqual([s.branchA]);
  });

  it('feeds the "flagged" mark on the owner\'s branch list', async () => {
    await paceFor(s.branchA, 4, 4);
    await paceFor(s.branchB, 5, 1);
    const res = await api().get('/api/branches/summary').set(auth(s.tokens.owner));
    expect(res.status, msg(res)).toBe(200);
    expect(res.body.find((b) => b.branch_id === s.branchB).flagged).toBe(true);
    expect(res.body.find((b) => b.branch_id === s.branchA).flagged).toBe(false);
  });
});

// ---------- dashboard ----------
describe('GET /dashboard: date range', () => {
  const bad = [
    ['only one end', () => `?from=${day(1)}`, /both be valid dates/],
    ['not a date', () => `?from=abc&to=${day(0)}`, /both be valid dates/],
    ['a date that does not exist', () => `?from=2026-02-30&to=${day(0)}`, /both be valid dates/],
    ['from after to', () => `?from=${day(0)}&to=${day(2)}`, /on or before/],
    ['to in the future', () => `?from=${day(0)}&to=${shiftDate(manilaToday(), 1)}`, /cannot be in the future/],
    ['more than 732 days', () => `?from=${day(732)}&to=${day(0)}`, /longer than 732 days/],
  ];
  it.each(bad)('refuses %s', async (_name, qs, pattern) => {
    const res = await get(`/dashboard${qs()}`);
    expect(res.status).toBe(400);
    expect(msg(res)).toMatch(pattern);
  });

  it('allows exactly 732 days', async () => {
    const res = await get(`/dashboard?from=${day(731)}&to=${day(0)}`);
    expect(res.status, msg(res)).toBe(200);
    expect(res.body.range).toEqual({ from: day(731), to: day(0) });
  });
});

describe('GET /dashboard: contents', () => {
  it('on a new database: today, both branches with zero sales, and nothing else', async () => {
    const body = await ok('/dashboard');
    expect(body.range).toEqual({ from: day(0), to: day(0) });
    expect(Number.isNaN(Date.parse(body.generated_at))).toBe(false);
    expect(body.branches.map((b) => [b.branch_name, b.sales_today, b.transactions_today])).toEqual([
      ['Branch A', 0, 0], ['Branch B', 0, 0],
    ]);
    expect(body.top_items).toEqual([]);
    expect(body.low_stock).toEqual([]);
    expect(body.unpaid).toEqual([]);
    expect(body.recommendations).toEqual([]);
    expect(body.recommendations_as_of).toBeNull();
    expect(body.active_items.map((i) => i.item_name).sort()).toEqual(['Chicken Adobo', 'Iced Tea', 'Sample Dish']);
    expect(Object.keys(body.active_items[0]).sort()).toEqual(['item_id', 'item_name']);
  });

  it('shows today\'s paid sales against the same period before, and open bills separately', async () => {
    await addSale({ branch: s.branchA, daysAgo: 0, time: '00:00:01', total: 500, lines: [[s.items.adobo, 3]] });
    await addSale({ branch: s.branchA, daysAgo: 0, time: '00:00:01', status: 'unpaid', total: 200, lines: [[s.items.tea, 1]] });
    await addSale({ branch: s.branchA, daysAgo: 1, time: '00:00:01', total: 300 });
    const body = await ok('/dashboard');

    expect(body.branches.find((b) => b.branch_id === s.branchA)).toMatchObject({
      sales_today: 500, transactions_today: 1, sales_yesterday: 300, transactions_yesterday: 1,
    });
    expect(body.branches.find((b) => b.branch_id === s.branchB)).toMatchObject({ sales_today: 0, sales_yesterday: 0 });

    expect(body.unpaid).toEqual([{ branch_id: s.branchA, bills: 1, amount: 200 }]);
    // best sellers count paid and unpaid items
    expect(body.top_items).toEqual(expect.arrayContaining([
      { branch_id: s.branchA, item_id: s.items.adobo, item_name: 'Chicken Adobo', total_sold: 3 },
      { branch_id: s.branchA, item_id: s.items.tea, item_name: 'Iced Tea', total_sold: 1 },
    ]));
    expect(body.top_items).toHaveLength(2);
  });

  it('compares a chosen range with the range of the same length just before it', async () => {
    await addSale({ branch: s.branchA, daysAgo: 3, total: 50 });
    await addSale({ branch: s.branchA, daysAgo: 2, total: 100 });
    await addSale({ branch: s.branchA, daysAgo: 1, total: 300 });

    const oneDay = await ok(`/dashboard?from=${day(1)}&to=${day(1)}`);
    expect(oneDay.range).toEqual({ from: day(1), to: day(1) });
    expect(oneDay.branches.find((b) => b.branch_id === s.branchA)).toMatchObject({
      sales_today: 300, transactions_today: 1, sales_yesterday: 100, transactions_yesterday: 1,
    });

    const twoDays = await ok(`/dashboard?from=${day(2)}&to=${day(1)}`);
    expect(twoDays.branches.find((b) => b.branch_id === s.branchA)).toMatchObject({
      sales_today: 400, transactions_today: 2, sales_yesterday: 50, transactions_yesterday: 1,
    });
  });

  it('adds the pace figures to each branch', async () => {
    await paceFor(s.branchA, 4, 2);
    const a = (await ok('/dashboard')).branches.find((b) => b.branch_id === s.branchA);
    expect(a).toMatchObject({ flagged: true, percent_below: 50, baseline_avg: 4, today_count: 2 });
    const b = (await ok('/dashboard')).branches.find((x) => x.branch_id === s.branchB);
    expect(b).toMatchObject({ flagged: false, percent_below: 0, baseline_avg: 0, today_count: 0 });
  });

  it('lists ingredients at or below their reorder level, for open branches only', async () => {
    await setStock(s.inv.chickenA, 2); // equal to the reorder level of 2
    await setStock(s.inv.chickenB, 1);
    await pool.query('UPDATE branches SET is_active = false WHERE branch_id = $1', [s.branchB]);
    expect((await ok('/dashboard')).low_stock).toEqual([{
      branch_id: s.branchA, branch_name: 'Branch A', ingredient_name: 'Chicken Thigh', unit: 'kg',
      quantity_on_hand: 2, reorder_threshold: 2,
    }]);
  });

  it('shows the latest saved advice from the last 3 days: biggest reorder first, only items that need action', async () => {
    const save = (item, daysAgo, trend, text, qty) =>
      pool.query(
        `INSERT INTO ai_forecasts (branch_id, item_id, computed_date, moving_avg_qty, trend_label, recommendation, reorder_qty)
         VALUES ($1, $2, $3::date, 1, $4, $5, $6)`,
        [s.branchA, item, day(daysAgo), trend, text, qty]
      );
    await save(s.items.adobo, 0, 'increasing', 'Buy chicken', 5);
    await save(s.items.adobo, 1, 'stable', 'Older answer', 99); // an older day for the same item is ignored
    await save(s.items.tea, 0, 'decreasing', 'Sell less', 0);
    await save(s.items.sample, 0, 'stable', 'All fine', 0); // stable and nothing to buy: not shown
    await save(s.items.hidden, 3, 'increasing', 'Too old', 9); // older than 2 days: not shown

    const body = await ok('/dashboard');
    expect(body.recommendations.map((r) => [r.item_name, r.reorder_qty, r.recommendation])).toEqual([
      ['Chicken Adobo', 5, 'Buy chicken'],
      ['Iced Tea', 0, 'Sell less'],
    ]);
    expect(body.recommendations[0]).toMatchObject({ branch_id: s.branchA, branch_name: 'Branch A', trend_label: 'increasing' });
    expect(Number.isNaN(Date.parse(body.recommendations_as_of))).toBe(false);
  });
});

// ---------- branch comparison ----------
describe('GET /branch-comparison', () => {
  it('uses the last 7 days when no period is given, and for an unknown period', async () => {
    for (const qs of ['', '?period=bogus', '?period=7d']) {
      expect(await ok(`/branch-comparison${qs}`)).toMatchObject({ period: '7d', from: day(6), to: day(0) });
    }
  });

  it('knows "today" and "30d"', async () => {
    expect(await ok('/branch-comparison?period=today')).toMatchObject({ period: 'today', from: day(0), to: day(0) });
    expect(await ok('/branch-comparison?period=30d')).toMatchObject({ period: '30d', from: day(29), to: day(0) });
  });

  it('accepts a custom range and checks it like the dashboard does', async () => {
    expect(await ok(`/branch-comparison?from=${day(5)}&to=${day(2)}`)).toMatchObject({ period: 'custom', from: day(5), to: day(2) });
    expect((await get(`/branch-comparison?from=${day(5)}`)).status).toBe(400);
    expect((await get(`/branch-comparison?from=${day(1)}&to=${day(3)}`)).status).toBe(400);
    expect((await get(`/branch-comparison?from=${day(0)}&to=${shiftDate(manilaToday(), 1)}`)).status).toBe(400);
  });

  describe('the figures', () => {
    beforeEach(async () => {
      await addSale({ branch: s.branchA, daysAgo: 1, type: 'dine-in', total: 100, vat: 10.71, lines: [[s.items.adobo, 2]] });
      await addSale({ branch: s.branchA, daysAgo: 2, type: 'take-out', total: 200, vat: 21.43, pwd: 5, lines: [[s.items.tea, 1]] });
      await addSale({ branch: s.branchA, daysAgo: 3, type: 'delivery', total: 300, vat: 32.14, lines: [[s.items.adobo, 1]] });
      await addSale({ branch: s.branchA, daysAgo: 10, total: 999 });                      // outside the 7 days
      await addSale({ branch: s.branchA, daysAgo: 1, status: 'voided', total: 777 });      // voided: not sales
      await addSale({ branch: s.branchA, daysAgo: 1, status: 'unpaid', total: 50 });
      await addSale({ branch: s.branchA, daysAgo: 20, status: 'unpaid', total: 70 });
      await setStock(s.inv.chickenA, 1); // below its reorder level of 2
    });

    it('adds up each branch\'s paid sales, order types, VAT, PWD discount and best seller', async () => {
      const { branches } = await ok('/branch-comparison');
      expect(branches.map((b) => b.branch_name)).toEqual(['Branch A', 'Branch B']);
      expect(branches[0]).toMatchObject({
        branch_id: s.branchA, sales: 600, orders: 3, avg_order_value: 200,
        dine_in: 1, take_out: 1, delivery: 1, vat_amount: 64.28, pwd_discount: 5,
        top_item: { name: 'Chicken Adobo', quantity: 3 },
      });
      expect(branches[1]).toMatchObject({
        branch_id: s.branchB, sales: 0, orders: 0, avg_order_value: 0, dine_in: 0, take_out: 0, delivery: 0,
        vat_amount: 0, pwd_discount: 0, top_item: null, unpaid_bills: 0, unpaid_amount: 0, low_stock_count: 0,
      });
    });

    it('shows open bills and low stock as they are now, whatever the date range', async () => {
      const [a] = (await ok('/branch-comparison?period=today')).branches;
      expect(a).toMatchObject({ sales: 0, orders: 0, unpaid_bills: 2, unpaid_amount: 120, low_stock_count: 1 });
    });

    it('can be limited to a custom range', async () => {
      const body = await ok(`/branch-comparison?from=${day(2)}&to=${day(1)}`);
      expect(body.branches[0]).toMatchObject({
        sales: 300, orders: 2, avg_order_value: 150, top_item: { name: 'Chicken Adobo', quantity: 2 },
      });
    });

    it('leaves out a closed (inactive) branch', async () => {
      await pool.query('UPDATE branches SET is_active = false WHERE branch_id = $1', [s.branchB]);
      expect((await ok('/branch-comparison')).branches.map((b) => b.branch_id)).toEqual([s.branchA]);
    });
  });
});

// ---------- food costing ----------
describe('GET /food-costing', () => {
  it('works out cost, margin and food cost % from the recipe', async () => {
    const { items, stats } = await ok('/food-costing');
    expect(items.map((i) => i.item_name)).toEqual(['Chicken Adobo', 'Hidden Special', 'Iced Tea', 'Sample Dish']);

    // 0.25 kg x 180 + 0.03 L x 90 = 47.70. Price 149. Margin 101.30 = 68.0%. Food cost 32.0%.
    expect(items[0]).toEqual({
      item_id: s.items.adobo, item_name: 'Chicken Adobo', category: 'Main', is_available: true, selling_price: 149,
      bom_count: 2, cost_per_serving: 47.7, gross_margin: 101.3, margin_percent: 68, food_cost_percent: 32,
    });
    expect(items[1]).toMatchObject({ item_name: 'Hidden Special', is_available: false });
    expect(items[2]).toMatchObject({
      item_name: 'Iced Tea', bom_count: 0, cost_per_serving: null, gross_margin: null, margin_percent: null, food_cost_percent: null,
    });

    const adobo = { item_id: s.items.adobo, item_name: 'Chicken Adobo', margin_percent: 68 };
    expect(stats).toEqual({
      total_items: 3, costed_items: 1, missing_recipe_count: 2, avg_food_cost_percent: 32,
      highest_margin: adobo, lowest_margin: adobo,
    });
  });

  it('picks the highest and lowest margin and averages the food cost % over available, costed dishes only', async () => {
    // Sample Dish: 100 g salt x 0.10 = 10.00 on 280 -> margin 96.4%, food cost 3.6%.
    // Hidden Special has a recipe too, but it is not on the menu, so it stays out of the figures.
    await pool.query(
      `INSERT INTO bill_of_materials (item_id, ingredient_id, quantity_per_unit, unit)
       VALUES ($1, $3, 100, 'g'), ($2, $3, 50, 'g')`,
      [s.items.sample, s.items.hidden, s.ingredients.salt]
    );
    const { items, stats } = await ok('/food-costing');
    expect(items.find((i) => i.item_name === 'Sample Dish')).toMatchObject({
      cost_per_serving: 10, gross_margin: 270, margin_percent: 96.4, food_cost_percent: 3.6,
    });
    expect(items.find((i) => i.item_name === 'Hidden Special')).toMatchObject({ cost_per_serving: 5, bom_count: 1 });
    expect(stats).toEqual({
      total_items: 3, costed_items: 2, missing_recipe_count: 1, avg_food_cost_percent: 17.8,
      highest_margin: { item_id: s.items.sample, item_name: 'Sample Dish', margin_percent: 96.4 },
      lowest_margin: { item_id: s.items.adobo, item_name: 'Chicken Adobo', margin_percent: 68 },
    });
  });

  it('has empty figures when no dish has a recipe', async () => {
    await pool.query('DELETE FROM bill_of_materials');
    const { stats } = await ok('/food-costing');
    expect(stats).toEqual({
      total_items: 3, costed_items: 0, missing_recipe_count: 3, avg_food_cost_percent: null,
      highest_margin: null, lowest_margin: null,
    });
  });
});

// ---------- the daily snapshot ----------
describe('saving the daily forecast (ai_forecasts)', () => {
  const refresh = () => analytics.refreshForecasts({ force: true });
  const saved = () =>
    rows(`SELECT branch_id, item_id, to_char(computed_date, 'YYYY-MM-DD') AS day, moving_avg_qty::float AS avg,
                 trend_label, reorder_qty::float AS reorder, recommendation, computed_at
            FROM ai_forecasts ORDER BY branch_id, item_id`);

  it('saves one row per sold dish per branch, with the biggest reorder in the advice', async () => {
    await chickenShortage();
    expect(await refresh()).toEqual({ saved: 1, forecast_date: day(0) });
    const [row] = await saved();
    expect(await count('ai_forecasts')).toBe(1);
    expect(row).toMatchObject({ branch_id: s.branchA, item_id: s.items.adobo, day: day(0), avg: 24, trend_label: 'stable', reorder: 12 });
    expect(row.recommendation).toBe(
      'Reorder about 12 kg of Chicken Thigh to cover the next 3 days. Chicken Adobo: Demand is steady. Keep current stock levels.'
    );
  });

  it('saves the trend and a note even when nothing needs buying', async () => {
    await sellDaily(s.branchA, s.items.adobo, [2, 2, 2, 2, 4, 4, 4]);
    await refresh();
    const [row] = await saved();
    expect(row).toMatchObject({ trend_label: 'increasing', reorder: 0 });
    expect(row.recommendation).toBe(
      'Chicken Adobo: Demand is up 100% compared with earlier in the period. Check ingredient stock.'
    );
  });

  it('saves nothing for a dish with fewer than 4 days of history', async () => {
    await sellDaily(s.branchA, s.items.adobo, [3, 3, 3]);
    expect(await refresh()).toEqual({ saved: 0, forecast_date: day(0) });
    expect(await count('ai_forecasts')).toBe(0);
  });

  it('a second run on the same day updates the row instead of adding another', async () => {
    await chickenShortage();
    await refresh();
    await pool.query(`UPDATE ai_forecasts SET computed_at = NOW() - INTERVAL '1 day'`);
    const [before] = await saved();

    await setStock(s.inv.chickenA, 18); // stock now covers the 3 days
    await setStock(s.inv.soyA, 5);
    expect(await refresh()).toMatchObject({ saved: 1 });

    const after = await saved();
    expect(after).toHaveLength(1);
    expect(after[0].reorder).toBe(0);
    expect(after[0].recommendation).toBe('Chicken Adobo: Demand is steady. Keep current stock levels.');
    expect(new Date(after[0].computed_at).getTime()).toBeGreaterThan(new Date(before.computed_at).getTime());
  });

  it('the dashboard shows what the snapshot saved', async () => {
    await chickenShortage();
    await refresh();
    const body = await ok('/dashboard');
    expect(body.recommendations).toHaveLength(1);
    expect(body.recommendations[0]).toMatchObject({ item_name: 'Chicken Adobo', reorder_qty: 12, trend_label: 'stable' });
    expect(body.recommendations_as_of).not.toBeNull();
  });

  it('the refresh button is limited to once every 30 minutes (a second request is skipped)', async () => {
    await chickenShortage();
    await refresh(); // sets the 30 minute clock
    expect(await analytics.refreshForecasts()).toEqual({ saved: 0, skipped: true, forecast_date: day(0) });

    const res = await api().post('/api/analytics/forecasts/refresh').set(auth(s.tokens.owner));
    expect(res.status, msg(res)).toBe(200);
    expect(res.body).toEqual({ saved: 0, skipped: true, forecast_date: day(0) });
  });
});

// ---------- known gaps ----------
describe('known gaps: each fails until analyticsController.js gets the id limit', () => {
  it.each(['/trends', '/procurement'])('%s answers 400 for a branch number too big for the database', async (path) => {
    const res = await get(`${path}?branchId=99999999999`);
    expect(res.status).toBe(400); // today it is 500: PostgreSQL rejects the number
  });
});