import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import {
  api, auth, pool, resetDatabase, seed, setStock, stockOf, ledgerMismatches, rows, count,
} from '../helpers/db.mjs';
import { requireSrc } from '../helpers/native.mjs';

const { manilaToday } = requireSrc('utils/dates');

let s;
beforeEach(async () => {
  await resetDatabase();
  s = await seed();
});
afterAll(() => pool.end());

const place = (token, body) => api().post('/api/orders').set(auth(token)).send(body);
const takeOut = (items, extra = {}) => ({ order_type: 'take-out', payment_method: 'cash', items, ...extra });
const adobo = (quantity = 1) => ({ item_id: s.items.adobo, quantity });

describe('placing an order', () => {
  it('prices the order on the server, deducts stock by recipe, and writes the ledger', async () => {
    // the browser tries to cheat with its own prices and totals
    const res = await place(s.tokens.cashierA, takeOut([{ ...adobo(2), unit_price: 1 }], { total_amount: 1 }));

    expect(res.status).toBe(201);
    const { order } = res.body;
    expect(order.total_amount).toBe(298); // 2 x 149
    expect(order.items).toEqual([
      { item_id: s.items.adobo, item_name: 'Chicken Adobo', quantity: 2, unit_price: 149, subtotal: 298 },
    ]);
    expect(order).toMatchObject({ branch_id: s.branchA, cashier_id: s.users.cashierA, status: 'paid', table_id: null });

    expect(await stockOf(s.inv.chickenA)).toBe(4.5); // 5 - 2 x 0.25
    expect(await stockOf(s.inv.soyA)).toBe(1.94); // 2 - 2 x 0.03
    expect(await stockOf(s.inv.chickenB)).toBe(5); // the other branch is untouched

    const sales = await rows(`SELECT * FROM inventory_movements WHERE movement_type = 'sale' ORDER BY inventory_id`);
    expect(sales).toHaveLength(2);
    expect(sales.every((m) => m.reference_type === 'transaction' && m.reference_id === order.transaction_id)).toBe(true);
    expect(sales.every((m) => m.performed_by === s.users.cashierA)).toBe(true);
    expect(Number(sales[0].quantity_delta)).toBe(-0.5);
    expect(await ledgerMismatches()).toEqual([]);
  });

  it('seats a dine-in party: occupies the table and keeps the customer details', async () => {
    const res = await place(s.tokens.cashierA, {
      order_type: 'dine-in', payment_method: 'gcash', table_id: s.tables.A1,
      customer_name: 'Maria Santos', guest_count: 3, items: [adobo()],
    });
    expect(res.status).toBe(201);
    expect(res.body.order).toMatchObject({ table_id: s.tables.A1, table_number: 1, customer_name: 'Maria Santos', guest_count: 3 });
    expect((await rows('SELECT status FROM tables WHERE table_id = $1', [s.tables.A1]))[0].status).toBe('occupied');
    expect((await rows('SELECT status FROM tables WHERE table_id = $1', [s.tables.A2]))[0].status).toBe('available');
  });

  it('deducts nothing for an item with no recipe', async () => {
    const res = await place(s.tokens.cashierA, takeOut([{ item_id: s.items.tea, quantity: 3 }]));
    expect(res.status).toBe(201);
    expect(res.body.order.total_amount).toBe(135);
    expect(await count('inventory_movements', `movement_type = 'sale'`)).toBe(0);
    expect(await stockOf(s.inv.chickenA)).toBe(5);
  });

  it('merges the same item sent on several lines', async () => {
    const res = await place(s.tokens.cashierA, takeOut([adobo(1), adobo(2)]));
    expect(res.status).toBe(201);
    expect(res.body.order.items).toHaveLength(1);
    expect(res.body.order.items[0].quantity).toBe(3);
    expect(await stockOf(s.inv.chickenA)).toBe(4.25);
  });

  it('succeeds when stock is exactly enough, and leaves zero', async () => {
    await setStock(s.inv.chickenA, 0.25);
    const res = await place(s.tokens.cashierA, takeOut([adobo(1)]));
    expect(res.status).toBe(201);
    expect(await stockOf(s.inv.chickenA)).toBe(0);
    expect(await ledgerMismatches()).toEqual([]);
  });

  it("uses the cashier's own branch and ignores any branch the browser claims", async () => {
    const res = await place(s.tokens.cashierA, takeOut([adobo()], { branch_id: s.branchB }));
    expect(res.status).toBe(201);
    expect(res.body.order.branch_id).toBe(s.branchA);
    expect(await stockOf(s.inv.chickenB)).toBe(5);
  });

  it('lets the owner order for a named branch, but not an unknown or closed one', async () => {
    expect((await place(s.tokens.owner, takeOut([adobo()], { branch_id: s.branchB }))).status).toBe(201);
    expect((await place(s.tokens.owner, takeOut([adobo()]))).status).toBe(400); // no branch named
    expect((await place(s.tokens.owner, takeOut([adobo()], { branch_id: 9999 }))).status).toBe(404);

    await pool.query('UPDATE branches SET is_active = false WHERE branch_id = $1', [s.branchA]);
    const closed = await place(s.tokens.owner, takeOut([adobo()], { branch_id: s.branchA }));
    expect(closed.status).toBe(403);
    expect(closed.body.message).toMatch(/deactivated/);
  });

  it('requires a sign-in', async () => {
    expect((await api().post('/api/orders').send(takeOut([adobo()]))).status).toBe(401);
  });
});

describe('an order that cannot be fulfilled changes nothing', () => {
  const snapshot = async () => ({
    stock: await stockOf(s.inv.chickenA),
    soy: await stockOf(s.inv.soyA),
    orders: await count('transactions'),
    lines: await count('transaction_items'),
    ledger: await count('inventory_movements'),
    tablesTaken: await count('tables', `status = 'occupied'`),
  });

  it('refuses when an ingredient is short, and names it', async () => {
    await setStock(s.inv.chickenA, 0.2);
    const before = await snapshot();
    const res = await place(s.tokens.cashierA, takeOut([adobo()]));
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/Insufficient stock for Chicken Thigh/);
    expect(await snapshot()).toEqual(before);
  });

  it('undoes the stock deduction when the table turns out to be taken', async () => {
    const first = await place(s.tokens.cashierA, { order_type: 'dine-in', payment_method: 'cash', table_id: s.tables.A1, items: [adobo()] });
    expect(first.status).toBe(201);

    const before = await snapshot();
    const second = await place(s.tokens.cashierA, { order_type: 'dine-in', payment_method: 'cash', table_id: s.tables.A1, items: [adobo()] });
    expect(second.status).toBe(409);
    expect(second.body.message).toMatch(/already occupied/);
    // stock was deducted before the table check ran, so this proves the rollback
    expect(await snapshot()).toEqual(before);
    expect(await ledgerMismatches()).toEqual([]);
  });

  it('refuses a hidden item and an unknown item', async () => {
    const before = await snapshot();
    const hidden = await place(s.tokens.cashierA, takeOut([{ item_id: s.items.hidden, quantity: 1 }]));
    expect(hidden.status).toBe(400);
    expect(hidden.body.message).toMatch(/unavailable: Hidden Special/);

    expect((await place(s.tokens.cashierA, takeOut([{ item_id: 99999, quantity: 1 }]))).status).toBe(404);
    expect(await snapshot()).toEqual(before);
  });

  it('refuses a table from another branch or a table that was removed', async () => {
    const other = await place(s.tokens.cashierA, { order_type: 'dine-in', payment_method: 'cash', table_id: s.tables.B1, items: [adobo()] });
    expect(other.status).toBe(404);

    await pool.query('UPDATE tables SET is_active = false WHERE table_id = $1', [s.tables.A2]);
    const retired = await place(s.tokens.cashierA, { order_type: 'dine-in', payment_method: 'cash', table_id: s.tables.A2, items: [adobo()] });
    expect(retired.status).toBe(404);
    expect(await count('transactions')).toBe(0);
  });

  it('refuses an ingredient the branch does not stock', async () => {
    await pool.query('DELETE FROM inventory_movements WHERE inventory_id = $1', [s.inv.soyA]);
    await pool.query('DELETE FROM inventory WHERE inventory_id = $1', [s.inv.soyA]);
    const res = await place(s.tokens.cashierA, takeOut([adobo()]));
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/No inventory record/);
    expect(await stockOf(s.inv.chickenA)).toBe(5);
  });
});

describe('request validation', () => {
  const bad = async (body, token = s.tokens.cashierA) => (await place(token, body)).status;

  it('rejects malformed orders with a 400', async () => {
    expect(await bad({ order_type: 'drive-thru', payment_method: 'cash', items: [adobo()] })).toBe(400);
    expect(await bad(takeOut([]))).toBe(400);
    expect(await bad(takeOut('nope'))).toBe(400);
    expect(await bad(takeOut([{ item_id: s.items.adobo, quantity: 0 }]))).toBe(400);
    expect(await bad(takeOut([{ item_id: s.items.adobo, quantity: 1.5 }]))).toBe(400);
    expect(await bad(takeOut([{ item_id: 'abc', quantity: 1 }]))).toBe(400);
    expect(await bad({ order_type: 'dine-in', payment_method: 'cash', items: [adobo()] })).toBe(400); // no table
    expect(await bad(takeOut([adobo()], { guest_count: 0 }))).toBe(400);
    expect(await bad(takeOut([adobo()], { customer_name: 'x'.repeat(101) }))).toBe(400);
    expect(await count('transactions')).toBe(0);
  });

  it('only accepts the payment methods the restaurant takes', async () => {
    expect(await bad(takeOut([adobo()], { payment_method: 'bitcoin' }))).toBe(400);
    expect(await bad(takeOut([adobo()], { payment_method: 'x'.repeat(40) }))).toBe(400);
    expect(await bad(takeOut([adobo()], { payment_method: '' }))).toBe(400);
    expect(await bad(takeOut([adobo()], { payment_method: 'gcash' }))).toBe(201);
  });

  it('rejects absurd quantities instead of crashing the database', async () => {
    expect(await bad(takeOut([{ item_id: s.items.tea, quantity: 10_000_000 }]))).toBe(400);
    expect(await bad(takeOut([{ item_id: s.items.tea, quantity: 3_000_000_000 }]))).toBe(400);
    expect(await count('transactions')).toBe(0);
  });

  it('rejects ids that are not whole numbers or are too large for the database', async () => {
    expect(await bad(takeOut([{ item_id: 3_000_000_000, quantity: 1 }]))).toBe(400);
    expect(await bad(takeOut([{ item_id: -1, quantity: 1 }]))).toBe(400);
    expect(await bad({ order_type: 'dine-in', payment_method: 'cash', table_id: 'abc', items: [adobo()] })).toBe(400);
    expect(await bad({ order_type: 'dine-in', payment_method: 'cash', table_id: 3_000_000_000, items: [adobo()] })).toBe(400);
    expect(await bad(takeOut([adobo()], { branch_id: 'abc' }), s.tokens.owner)).toBe(400);
  });

  it('rejects an order with a huge number of lines', async () => {
    const lines = Array.from({ length: 500 }, () => ({ item_id: s.items.tea, quantity: 1 }));
    expect(await bad(takeOut(lines))).toBe(400);
  });
});

describe('two cashiers at the same moment', () => {
  it('lets only one of two orders take the last of an ingredient', async () => {
    await setStock(s.inv.chickenA, 0.3); // enough for one adobo (0.25), not two

    // Hold the stock row ourselves so BOTH orders are in flight at once. Without this the first order
    // can finish before the second starts, and the test would pass even if the row lock were missing.
    const holder = await pool.connect();
    await holder.query('BEGIN');
    await holder.query('SELECT 1 FROM inventory WHERE inventory_id = $1 FOR UPDATE', [s.inv.chickenA]);

    const pending = [
      place(s.tokens.cashierA, takeOut([adobo()])).then((r) => r),
      place(s.tokens.cashierA, takeOut([adobo()])).then((r) => r),
    ];
    await new Promise((resolve) => setTimeout(resolve, 500)); // let both reach the lock
    await holder.query('COMMIT');
    holder.release();
    const results = await Promise.all(pending);

    expect(results.map((r) => r.status).sort()).toEqual([201, 400]);
    expect(results.find((r) => r.status === 400).body.message).toMatch(/Insufficient stock/);
    expect(await stockOf(s.inv.chickenA)).toBe(0.05);
    expect(await count('transactions')).toBe(1);
    expect(await ledgerMismatches()).toEqual([]);
  });

  it('seats only one party at a table', async () => {
    const dineIn = () => place(s.tokens.cashierA, { order_type: 'dine-in', payment_method: 'cash', table_id: s.tables.A3, items: [adobo()] });
    const results = await Promise.all([dineIn(), dineIn(), dineIn()]);

    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    expect(await count('transactions')).toBe(1);
    expect(await stockOf(s.inv.chickenA)).toBe(4.75); // the losers' stock was given back
    expect(await ledgerMismatches()).toEqual([]);
  });

  it('keeps the ledger balanced after a burst of mixed orders', async () => {
    const orders = Array.from({ length: 8 }, (_, i) => place(s.tokens.cashierA, takeOut([adobo(1 + (i % 2))])));
    const results = await Promise.all(orders);
    expect(results.every((r) => r.status === 201)).toBe(true);
    expect(await stockOf(s.inv.chickenA)).toBe(5 - 0.25 * 12); // 4 x 1 + 4 x 2 = 12 servings
    expect(await ledgerMismatches()).toEqual([]);
  });
});

describe('reading orders and receipts', () => {
  it('lets a cashier read their own branch only', async () => {
    const { body } = await place(s.tokens.cashierA, takeOut([adobo()]));
    const id = body.order.transaction_id;

    const own = await api().get(`/api/orders/${id}`).set(auth(s.tokens.cashierA));
    expect(own.status).toBe(200);
    expect(own.body.items).toHaveLength(1);

    expect((await api().get(`/api/orders/${id}`).set(auth(s.tokens.cashierB))).status).toBe(403);
    expect((await api().get(`/api/orders/${id}/receipt`).set(auth(s.tokens.cashierB))).status).toBe(403);
    expect((await api().get(`/api/orders/${id}`).set(auth(s.tokens.owner))).status).toBe(200);
    expect((await api().get('/api/orders/99999').set(auth(s.tokens.owner))).status).toBe(404);
    expect((await api().get('/api/orders/abc').set(auth(s.tokens.owner))).status).toBe(400);
  });

  it('builds a receipt with numbers, the saved wording, and the order details', async () => {
    await pool.query(`INSERT INTO receipt_settings (branch_id, business_name, footer_message) VALUES ($1, 'Test Bistro', 'See you soon')`, [s.branchA]);
    const { body } = await place(s.tokens.cashierA, {
      order_type: 'dine-in', payment_method: 'gcash', table_id: s.tables.A1, customer_name: 'Maria', guest_count: 2, items: [adobo(2)],
    });
    const res = await api().get(`/api/orders/${body.order.transaction_id}/receipt`).set(auth(s.tokens.cashierA));

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      order_number: body.order.transaction_id, business_name: 'Test Bistro', footer_message: 'See you soon',
      branch: 'Branch A', cashier: 'Ana Cashier', order_type: 'dine-in', table_number: 1,
      customer_name: 'Maria', guest_count: 2, payment_method: 'gcash', total_amount: 298,
    });
    expect(res.body.items[0]).toMatchObject({ item_name: 'Chicken Adobo', quantity: 2, unit_price: 149, subtotal: 298 });
    expect(typeof res.body.total_amount).toBe('number');
    expect(typeof res.body.items[0].unit_price).toBe('number');
  });

  it('falls back to the default wording, but respects a footer cleared on purpose', async () => {
    const a = await place(s.tokens.cashierA, takeOut([adobo()]));
    const defaults = await api().get(`/api/orders/${a.body.order.transaction_id}/receipt`).set(auth(s.tokens.cashierA));
    expect(defaults.body.business_name).toBe("Filipee's Bistro");
    expect(defaults.body.footer_message).toMatch(/Thank you/);

    await pool.query(`INSERT INTO receipt_settings (branch_id, business_name, footer_message) VALUES ($1, 'Quiet Cafe', '')`, [s.branchA]);
    const cleared = await api().get(`/api/orders/${a.body.order.transaction_id}/receipt`).set(auth(s.tokens.cashierA));
    expect(cleared.body.business_name).toBe('Quiet Cafe');
    expect(cleared.body.footer_message).toBe('');
  });

  it("shows a cashier only their branch's orders, for the Manila day asked for", async () => {
    await place(s.tokens.cashierA, takeOut([adobo()]));
    await place(s.tokens.cashierB, takeOut([adobo()]));

    // one order just after Manila midnight today, one just before it
    const midnight = `(((NOW() AT TIME ZONE 'Asia/Manila')::date)::timestamp AT TIME ZONE 'Asia/Manila')`;
    await pool.query(
      `INSERT INTO transactions (branch_id, cashier_id, order_type, status, total_amount, payment_method, transaction_at)
       VALUES ($1, $2, 'take-out', 'paid', 10, 'cash', ${midnight} + INTERVAL '30 minutes'),
              ($1, $2, 'take-out', 'paid', 20, 'cash', ${midnight} - INTERVAL '30 minutes')`,
      [s.branchA, s.users.cashierA]
    );

    const today = await api().get(`/api/orders?date=${manilaToday()}`).set(auth(s.tokens.cashierA));
    expect(today.status).toBe(200);
    expect(today.body.every((o) => o.branch_id === s.branchA)).toBe(true);
    expect(today.body.map((o) => Number(o.total_amount)).sort((a, b) => a - b)).toEqual([10, 149]); // not the 23:30 one

    expect((await api().get('/api/orders?date=not-a-date').set(auth(s.tokens.cashierA))).status).toBe(400);
  });
});
