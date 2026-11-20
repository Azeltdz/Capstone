import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import {
  api, auth, pool, resetDatabase, seed, stockOf, ledgerMismatches, rows, count, msg, tableStatus,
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
const patch = (token, url, body = {}) => api().patch(url).set(auth(token)).send(body);
const adobo = (quantity = 1) => ({ item_id: s.items.adobo, quantity });
const takeOut = (items, extra = {}) => ({ order_type: 'take-out', payment_method: 'cash', items, ...extra });
const unpaidTakeOut = (extra = {}) => ({ order_type: 'take-out', payment_status: 'unpaid', items: [adobo()], ...extra });
// An unpaid dine-in bill (pay later) at a table.
const unpaidAt = (token, table, extra = {}) =>
  place(token, { order_type: 'dine-in', payment_status: 'unpaid', table_id: table, guest_count: 2, items: [adobo()], ...extra });
const idOf = (res) => res.body.order.transaction_id;
const A = () => s.tokens.cashierA;
const B = () => s.tokens.cashierB;
const row = async (id) => (await rows('SELECT * FROM transactions WHERE transaction_id = $1', [id]))[0];

describe('settling a bill', () => {
  it('turns an unpaid bill into a paid one with cash, and keeps the cash received', async () => {
    const id = idOf(await unpaidAt(A(), s.tables.A1));
    const res = await patch(A(), `/api/orders/${id}/payment`, { payment_method: 'cash', amount_tendered: 200 });
    expect(res.status).toBe(200);
    expect(res.body.order).toMatchObject({ status: 'paid', payment_status: 'paid', payment_method: 'cash' });
    expect(Number(res.body.order.amount_tendered)).toBe(200);
    expect(res.body.order.paid_at).toBeTruthy();
  });

  it('refuses less cash than the total and leaves the bill unpaid', async () => {
    const id = idOf(await unpaidAt(A(), s.tables.A1)); // 149
    const res = await patch(A(), `/api/orders/${id}/payment`, { payment_method: 'cash', amount_tendered: 100 });
    expect(res.status).toBe(400);
    expect(msg(res)).toMatch(/Cash received/);
    expect((await row(id)).status).toBe('unpaid');
  });

  it('settles by GCash with a 13-digit reference that is unique', async () => {
    const first = idOf(await unpaidAt(A(), s.tables.A1));
    const second = idOf(await unpaidAt(A(), s.tables.A2));
    const pay = (id, body) => patch(A(), `/api/orders/${id}/payment`, { payment_method: 'gcash', ...body });

    expect((await pay(first, {})).status).toBe(400); // reference missing
    expect((await pay(first, { payment_reference: '12345' })).status).toBe(400);
    const ok = await pay(first, { payment_reference: '1234 567 890123' });
    expect(ok.status).toBe(200);
    expect(ok.body.order.payment_reference).toBe('1234567890123');

    const reused = await pay(second, { payment_reference: '1234567890123' });
    expect(reused.status).toBe(400);
    expect(msg(reused)).toMatch(/already used/);
    expect((await row(second)).status).toBe('unpaid');
  });

  it('can settle by photo, with no reference number', async () => {
    const id = idOf(await unpaidAt(A(), s.tables.A1));
    const res = await patch(A(), `/api/orders/${id}/payment`, { payment_method: 'gcash', proof_method: 'photo' });
    expect(res.status).toBe(200);
    expect(res.body.order.payment_reference).toBeNull();
  });

  it('refuses an invalid method, and cash received on GCash', async () => {
    const id = idOf(await unpaidAt(A(), s.tables.A1));
    expect((await patch(A(), `/api/orders/${id}/payment`, { payment_method: 'paypal' })).status).toBe(400);
    expect((await patch(A(), `/api/orders/${id}/payment`, { payment_method: 'gcash', payment_reference: '1234567890123', amount_tendered: 500 })).status).toBe(400);
    expect((await patch(A(), `/api/orders/abc/payment`, { payment_method: 'cash' })).status).toBe(400);
  });

  it('refuses to settle an order that is already paid, voided, missing or from another branch', async () => {
    const id = idOf(await unpaidAt(A(), s.tables.A1));
    expect((await patch(A(), `/api/orders/${id}/payment`, { payment_method: 'cash' })).status).toBe(200);
    const again = await patch(A(), `/api/orders/${id}/payment`, { payment_method: 'cash' });
    expect(again.status).toBe(409);
    expect(msg(again)).toMatch(/already paid/);

    const voided = idOf(await place(A(), unpaidTakeOut()));
    await patch(A(), `/api/orders/${voided}/void`, { reason: 'Wrong order' });
    expect((await patch(A(), `/api/orders/${voided}/payment`, { payment_method: 'cash' })).status).toBe(409);

    expect((await patch(A(), '/api/orders/99999/payment', { payment_method: 'cash' })).status).toBe(404);

    const other = idOf(await place(A(), unpaidTakeOut()));
    expect((await patch(B(), `/api/orders/${other}/payment`, { payment_method: 'cash' })).status).toBe(404);
    expect((await patch(s.tokens.owner, `/api/orders/${other}/payment`, { payment_method: 'cash' })).status).toBe(200);
  });

  it('records the payment once when two cashiers tap Settle at the same moment', async () => {
    const id = idOf(await place(A(), unpaidTakeOut()));
    const settle = () => patch(A(), `/api/orders/${id}/payment`, { payment_method: 'cash' });
    const results = await Promise.all([settle(), settle()]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  });
});

describe('completing an order', () => {
  it('does not deduct stock a second time', async () => {
    const id = idOf(await place(A(), takeOut([adobo()])));
    expect(await stockOf(s.inv.chickenA)).toBe(4.75);
    expect(await count('inventory_movements', `movement_type = 'sale'`)).toBe(2);

    const res = await patch(A(), `/api/orders/${id}/status`, { order_status: 'completed' });
    expect(res.status).toBe(200);
    expect(res.body.order.order_status).toBe('completed');

    expect(await stockOf(s.inv.chickenA)).toBe(4.75); // the database trigger must stay quiet
    expect(await count('inventory_movements', `movement_type = 'sale'`)).toBe(2);
    expect(await ledgerMismatches()).toEqual([]);
  });

  it('can be completed while still unpaid, and completing twice is harmless', async () => {
    const id = idOf(await unpaidAt(A(), s.tables.A1));
    const first = await patch(A(), `/api/orders/${id}/status`, { order_status: 'completed' });
    expect(first.body.order).toMatchObject({ order_status: 'completed', status: 'unpaid' });
    const second = await patch(A(), `/api/orders/${id}/status`, { order_status: 'completed' });
    expect(second.status).toBe(200);
    expect(await stockOf(s.inv.chickenA)).toBe(4.75);
  });

  it('refuses a bad status, an unknown order and another branch', async () => {
    const id = idOf(await place(A(), takeOut([adobo()])));
    expect((await patch(A(), `/api/orders/${id}/status`, { order_status: 'cancelled' })).status).toBe(400);
    expect((await patch(A(), '/api/orders/99999/status', { order_status: 'completed' })).status).toBe(404);
    expect((await patch(B(), `/api/orders/${id}/status`, { order_status: 'completed' })).status).toBe(404);
  });
});

describe('voiding an order', () => {
  it('puts the exact stock back, writes void rows, and frees the table', async () => {
    const id = idOf(await unpaidAt(A(), s.tables.A1, { items: [adobo(2)] }));
    expect(await stockOf(s.inv.chickenA)).toBe(4.5);
    expect(await tableStatus(s.tables.A1)).toBe('occupied');

    const res = await patch(A(), `/api/orders/${id}/void`, { reason: 'Wrong order' });
    expect(res.status).toBe(200);
    expect(res.body.order).toMatchObject({ status: 'voided', void_reason: 'Wrong order', voided_by: s.users.cashierA, table_id: null });

    expect(await stockOf(s.inv.chickenA)).toBe(5);
    expect(await stockOf(s.inv.soyA)).toBe(2);
    const moves = await rows('SELECT movement_type FROM inventory_movements WHERE reference_id = $1 ORDER BY movement_id', [id]);
    expect(moves.map((m) => m.movement_type)).toEqual(['sale', 'sale', 'void', 'void']);
    expect(await ledgerMismatches()).toEqual([]);
    expect(await tableStatus(s.tables.A1)).toBe('available');
  });

  it('leaves the table seated when another party is still there', async () => {
    const first = idOf(await unpaidAt(A(), s.tables.A1, { guest_count: 2 }));
    await unpaidAt(A(), s.tables.A1, { guest_count: 1, join_table: true });
    expect((await patch(A(), `/api/orders/${first}/void`, { reason: 'Left early' })).status).toBe(200);
    expect(await tableStatus(s.tables.A1)).toBe('occupied');
  });

  it('needs a reason of 3 to 200 characters', async () => {
    const id = idOf(await place(A(), unpaidTakeOut()));
    expect((await patch(A(), `/api/orders/${id}/void`, {})).status).toBe(400);
    expect((await patch(A(), `/api/orders/${id}/void`, { reason: 'ab' })).status).toBe(400);
    expect((await patch(A(), `/api/orders/${id}/void`, { reason: 'x'.repeat(201) })).status).toBe(400);
    expect((await patch(A(), `/api/orders/${id}/void`, { reason: '<b>no</b>' })).status).toBe(400);
    expect((await row(id)).status).toBe('unpaid');
  });

  it("refuses a paid order, a completed order, and one that is already voided", async () => {
    const paid = idOf(await place(A(), takeOut([adobo()])));
    const paidRes = await patch(A(), `/api/orders/${paid}/void`, { reason: 'Mistake' });
    expect(paidRes.status).toBe(400);
    expect(msg(paidRes)).toMatch(/can't be voided/);

    const done = idOf(await place(A(), unpaidTakeOut()));
    await patch(A(), `/api/orders/${done}/status`, { order_status: 'completed' });
    const doneRes = await patch(A(), `/api/orders/${done}/void`, { reason: 'Mistake' });
    expect(doneRes.status).toBe(400);
    expect(msg(doneRes)).toMatch(/completed order/);

    const once = idOf(await place(A(), unpaidTakeOut()));
    expect((await patch(A(), `/api/orders/${once}/void`, { reason: 'Mistake' })).status).toBe(200);
    const twice = await patch(A(), `/api/orders/${once}/void`, { reason: 'Mistake' });
    expect(twice.status).toBe(400);
    expect(msg(twice)).toMatch(/already voided/);
    expect(await ledgerMismatches()).toEqual([]);
  });

  it('keeps branches apart, but lets the owner void any branch', async () => {
    const id = idOf(await place(A(), unpaidTakeOut()));
    expect((await patch(B(), `/api/orders/${id}/void`, { reason: 'Not mine' })).status).toBe(404);
    expect((await patch(A(), '/api/orders/99999/void', { reason: 'Not there' })).status).toBe(404);
    const res = await patch(s.tokens.owner, `/api/orders/${id}/void`, { reason: 'Owner decision' });
    expect(res.status).toBe(200);
    expect(res.body.order.voided_by).toBe(s.users.owner);
  });
});

describe('transferring an order to another table', () => {
  const transfer = (token, id, to_table_id) => patch(token, `/api/orders/${id}/transfer`, { to_table_id });

  it('moves the bill to an empty table and frees the old one', async () => {
    const id = idOf(await unpaidAt(A(), s.tables.A1));
    const res = await transfer(A(), id, s.tables.A2);
    expect(res.status).toBe(200);
    expect(res.body.order).toMatchObject({ table_id: s.tables.A2, table_number: 2 });
    expect(await tableStatus(s.tables.A1)).toBe('available');
    expect(await tableStatus(s.tables.A2)).toBe('occupied');
  });

  it('keeps the old table seated when another party is still on it', async () => {
    const first = idOf(await unpaidAt(A(), s.tables.A1, { guest_count: 2 }));
    await unpaidAt(A(), s.tables.A1, { guest_count: 1, join_table: true });
    expect((await transfer(A(), first, s.tables.A2)).status).toBe(200);
    expect(await tableStatus(s.tables.A1)).toBe('occupied');
  });

  it('refuses a table that is taken, from another branch, or the same table', async () => {
    const id = idOf(await unpaidAt(A(), s.tables.A1));
    await unpaidAt(A(), s.tables.A3);
    const taken = await transfer(A(), id, s.tables.A3);
    expect(taken.status).toBe(400);
    expect(msg(taken)).toMatch(/not available/);
    expect((await transfer(A(), id, s.tables.B1)).status).toBe(400);
    const same = await transfer(A(), id, s.tables.A1);
    expect(same.status).toBe(400);
    expect(msg(same)).toMatch(/already on that table/);
    expect(await tableStatus(s.tables.A1)).toBe('occupied');
  });

  it('only moves an active dine-in order', async () => {
    const takeaway = idOf(await place(A(), unpaidTakeOut()));
    expect(msg(await transfer(A(), takeaway, s.tables.A2))).toMatch(/dine-in/);

    const dine = idOf(await unpaidAt(A(), s.tables.A1));
    await patch(A(), `/api/orders/${dine}/void`, { reason: 'Mistake' });
    expect((await transfer(A(), dine, s.tables.A2)).status).toBe(400);
  });

  it('checks the request and the branch', async () => {
    const id = idOf(await unpaidAt(A(), s.tables.A1));
    expect((await patch(A(), `/api/orders/${id}/transfer`, {})).status).toBe(400);
    expect((await transfer(B(), id, s.tables.B1)).status).toBe(404);
    expect((await transfer(A(), 99999, s.tables.A2)).status).toBe(404);
  });
});

describe('combining orders into one bill', () => {
  const combine = (token, main_id, other_ids) => api().post('/api/orders/combine').set(auth(token)).send({ main_id, other_ids });

  async function twoParties() {
    const first = idOf(await unpaidAt(A(), s.tables.A1, { guest_count: 2 }));
    const second = idOf(await unpaidAt(A(), s.tables.A2, {
      guest_count: 1, items: [adobo(2)], containers: [{ code: 'RE750', quantity: 1 }],
    }));
    return { first, second };
  }

  it('adds items, containers and guests into the main order and recalculates the total', async () => {
    const { first, second } = await twoParties();
    const res = await combine(A(), first, [second]);
    expect(res.status).toBe(200);

    const o = res.body.order;
    expect(Number(o.total_amount)).toBe(457); // 3 x 149 + one Ra750 container
    expect(Number(o.container_fee)).toBe(10);
    expect(o.guest_count).toBe(3);
    expect(o.items).toHaveLength(1);
    expect(o.items[0]).toMatchObject({ item_id: s.items.adobo, quantity: 3 });
    expect(o.containers).toHaveLength(1);

    const merged = await row(second);
    expect(merged).toMatchObject({ status: 'voided', merged_into: first, table_id: null });
    expect(merged.void_reason).toBe(`Combined into order #${first}`);
    expect(await tableStatus(s.tables.A2)).toBe('available');
    expect(await tableStatus(s.tables.A1)).toBe('occupied');
  });

  it('moves the used stock to the main order, so voiding it gives all of it back', async () => {
    const { first, second } = await twoParties();
    expect(await stockOf(s.inv.chickenA)).toBe(4.25);
    await combine(A(), first, [second]);
    expect(await count('inventory_movements', `movement_type = 'sale' AND reference_id = $1`, [first])).toBe(4);

    expect((await patch(A(), `/api/orders/${first}/void`, { reason: 'Whole table left' })).status).toBe(200);
    expect(await stockOf(s.inv.chickenA)).toBe(5);
    expect(await stockOf(s.inv.soyA)).toBe(2);
    expect(await ledgerMismatches()).toEqual([]);
  });

  it('refuses a paid order, a take-out order, or orders from two branches', async () => {
    const { first, second } = await twoParties();
    await patch(A(), `/api/orders/${second}/payment`, { payment_method: 'cash' });
    expect(msg(await combine(A(), first, [second]))).toMatch(/Only unpaid/);

    const takeaway = idOf(await place(A(), unpaidTakeOut()));
    expect((await combine(A(), first, [takeaway])).status).toBe(400);

    const ownerOrder = (table, branch_id) =>
      place(s.tokens.owner, { order_type: 'dine-in', payment_status: 'unpaid', table_id: table, guest_count: 1, items: [adobo()], branch_id });
    const inA = idOf(await ownerOrder(s.tables.A3, s.branchA));
    const inB = idOf(await ownerOrder(s.tables.B1, s.branchB));
    expect(msg(await combine(s.tokens.owner, inA, [inB]))).toMatch(/same branch/);
  });

  it('checks the request and the branch', async () => {
    const { first, second } = await twoParties();
    expect((await combine(A(), first, [first])).status).toBe(400); // needs two different orders
    expect((await combine(A(), first, [])).status).toBe(400);
    expect((await combine(A(), first, [99999])).status).toBe(404);
    expect((await combine(B(), first, [second])).status).toBe(404);
    expect(await count('transactions', `status = 'voided'`)).toBe(0);
  });
});

describe('receipts', () => {
  it('lists containers as lines and shows cash and change', async () => {
    const { body } = await place(A(), takeOut([adobo(2)], { amount_tendered: 500, containers: [{ code: 'RE750', quantity: 2 }] }));
    const res = await api().get(`/api/orders/${idOf({ body })}/receipt`).set(auth(A()));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ total_amount: 318, amount_tendered: 500, change_amount: 182, payment_status: 'paid' });
    expect(res.body.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ item_name: 'Container Ra750', quantity: 2, unit_price: 10, subtotal: 20 }),
    ]));
  });

  it('lists the delivery fee as its own line', async () => {
    const { body } = await place(A(), {
      order_type: 'delivery', payment_method: 'cash', items: [adobo()],
      delivery: {
        fulfilment: 'delivery', phone: '09171234567', province: 'Rizal', city_municipality: 'Antipolo City', barangay: 'San Roque',
        street: '12 Test St', zip_code: '1870', delivery_fee: 50, requested_at: new Date(Date.now() + 7200_000).toISOString(),
      },
    });
    const res = await api().get(`/api/orders/${body.order.transaction_id}/receipt`).set(auth(A()));
    expect(res.body.items).toEqual(expect.arrayContaining([expect.objectContaining({ item_name: 'Delivery fee', unit_price: 50 })]));
  });

  it('shows an unpaid bill as unpaid, with no payment method', async () => {
    const id = idOf(await place(A(), unpaidTakeOut()));
    const res = await api().get(`/api/orders/${id}/receipt`).set(auth(A()));
    expect(res.body).toMatchObject({ payment_status: 'unpaid', payment_method: null, amount_tendered: null, change_amount: null });
  });

  it('uses the saved receipt wording, falls back to defaults, and respects a footer cleared on purpose', async () => {
    const id = idOf(await place(A(), takeOut([adobo()])));
    const defaults = await api().get(`/api/orders/${id}/receipt`).set(auth(A()));
    expect(defaults.body.business_name.length).toBeGreaterThan(0);
    expect(defaults.body.footer_message.length).toBeGreaterThan(0);

    await pool.query(`INSERT INTO receipt_settings (branch_id, business_name, footer_message) VALUES ($1, 'Test Bistro', 'See you soon')`, [s.branchA]);
    const saved = await api().get(`/api/orders/${id}/receipt`).set(auth(A()));
    expect(saved.body).toMatchObject({ business_name: 'Test Bistro', footer_message: 'See you soon', branch: 'Branch A', cashier: 'Ana Cashier' });

    await pool.query(`UPDATE receipt_settings SET footer_message = '' WHERE branch_id = $1`, [s.branchA]);
    const cleared = await api().get(`/api/orders/${id}/receipt`).set(auth(A()));
    expect(cleared.body.footer_message).toBe('');
  });

  it('lets a cashier read their own branch only, and the owner anything', async () => {
    const id = idOf(await place(A(), takeOut([adobo()])));
    expect((await api().get(`/api/orders/${id}`).set(auth(A()))).status).toBe(200);
    expect((await api().get(`/api/orders/${id}`).set(auth(B()))).status).toBe(403);
    expect((await api().get(`/api/orders/${id}/receipt`).set(auth(B()))).status).toBe(403);
    expect((await api().get(`/api/orders/${id}`).set(auth(s.tokens.owner))).status).toBe(200);
    expect((await api().get('/api/orders/99999').set(auth(s.tokens.owner))).status).toBe(404);
    expect((await api().get('/api/orders/abc').set(auth(s.tokens.owner))).status).toBe(400);
  });
});

describe('the orders list', () => {
  it("shows a cashier only their branch's orders, for the Manila day asked for", async () => {
    await place(A(), takeOut([adobo()]));
    await place(B(), takeOut([adobo()]));

    // one order just after Manila midnight today, one just before it
    const midnight = `(((NOW() AT TIME ZONE 'Asia/Manila')::date)::timestamp AT TIME ZONE 'Asia/Manila')`;
    await pool.query(
      `INSERT INTO transactions (branch_id, cashier_id, order_type, status, total_amount, payment_method, transaction_at)
       VALUES ($1, $2, 'take-out', 'paid', 10, 'cash', ${midnight} + INTERVAL '30 minutes'),
              ($1, $2, 'take-out', 'paid', 20, 'cash', ${midnight} - INTERVAL '30 minutes')`,
      [s.branchA, s.users.cashierA]
    );

    const today = await api().get(`/api/orders?date=${manilaToday()}`).set(auth(A()));
    expect(today.status).toBe(200);
    expect(today.body.every((o) => o.branch_id === s.branchA)).toBe(true);
    expect(today.body.map((o) => Number(o.total_amount)).sort((a, b) => a - b)).toEqual([10, 149]); // not the 23:30 one

    expect((await api().get('/api/orders?date=not-a-date').set(auth(A()))).status).toBe(400);
  });

  it('filters by payment status, order type and the first letters of the customer name', async () => {
    await place(A(), takeOut([adobo()], { customer_name: 'Maria Santos' }));
    await place(A(), unpaidTakeOut({ customer_name: 'Juan Cruz' }));
    await unpaidAt(A(), s.tables.A1, { customer_name: 'Marco Polo' });

    const get = async (qs) => (await api().get(`/api/orders?${qs}`).set(auth(A()))).body;
    expect((await get('payment_status=unpaid')).every((o) => o.payment_status === 'unpaid')).toBe(true);
    expect(await get('payment_status=unpaid')).toHaveLength(2);
    expect(await get('order_type=dine-in')).toHaveLength(1);
    expect((await get('search=Mar')).map((o) => o.customer_name).sort()).toEqual(['Marco Polo', 'Maria Santos']);
    expect(await get('search=%25')).toHaveLength(0); // a typed % is not a wildcard

    expect((await api().get('/api/orders?payment_status=maybe').set(auth(A()))).status).toBe(400);
    expect((await api().get('/api/orders?order_type=drive-thru').set(auth(A()))).status).toBe(400);
  });

  it('lets the owner pick a branch, while a cashier cannot look at another one', async () => {
    await place(A(), takeOut([adobo()]));
    await place(B(), takeOut([adobo()]));
    const owner = await api().get(`/api/orders?branch_id=${s.branchB}`).set(auth(s.tokens.owner));
    expect(owner.body.every((o) => o.branch_id === s.branchB)).toBe(true);
    const sneaky = await api().get(`/api/orders?branch_id=${s.branchB}`).set(auth(A()));
    expect(sneaky.body.every((o) => o.branch_id === s.branchA)).toBe(true);
  });
});

describe('GCash receipt photo (storage is replaced by a stand-in, nothing is uploaded)', () => {
  const gcashOrder = async () =>
    idOf(await place(A(), takeOut([adobo()], { payment_method: 'gcash', payment_reference: '1234567890123' })));
  const upload = (token, id) =>
    api().post(`/api/orders/${id}/proof`).set(auth(token)).attach('proof', Buffer.from('fake image bytes'), { filename: 'p.png', contentType: 'image/png' });

  it('saves the photo path on a paid GCash order and hands back a link', async () => {
    const id = await gcashOrder();
    expect((await api().get(`/api/orders/${id}/proof`).set(auth(A()))).status).toBe(404); // none yet

    const res = await upload(A(), id);
    expect(res.status).toBe(200);
    expect((await row(id)).payment_proof_path).toBe(`${s.branchA}/${id}-test.jpg`);

    const link = await api().get(`/api/orders/${id}/proof`).set(auth(A()));
    expect(link.status).toBe(200);
    expect(link.body.url).toBe(`https://example.test/signed/${s.branchA}/${id}-test.jpg`);
  });

  it('refuses a photo on a cash order or an unpaid one', async () => {
    const cash = idOf(await place(A(), takeOut([adobo()])));
    const res = await upload(A(), cash);
    expect(res.status).toBe(400);
    expect(msg(res)).toMatch(/paid GCash order/);
    expect((await upload(A(), idOf(await place(A(), unpaidTakeOut())))).status).toBe(400);
  });

  it('refuses a missing file and a file that is not a photo', async () => {
    const id = await gcashOrder();
    const none = await api().post(`/api/orders/${id}/proof`).set(auth(A()));
    expect(none.status).toBe(400);
    expect(msg(none)).toMatch(/Choose a photo/);

    const text = await api().post(`/api/orders/${id}/proof`).set(auth(A()))
      .attach('proof', Buffer.from('hello'), { filename: 'a.txt', contentType: 'text/plain' });
    expect(text.status).toBe(400);
    expect(msg(text)).toMatch(/JPG, PNG or WebP/);
  });

  it('keeps branches apart', async () => {
    const id = await gcashOrder();
    expect((await upload(B(), id)).status).toBe(404);
    expect((await api().get(`/api/orders/${id}/proof`).set(auth(B()))).status).toBe(404);
  });
});

// These four fail today. Each passes after the small fix described in tests/README.md.
describe('known gaps: each fails until its fix from tests/README.md is applied', () => {
  it('refuses a completed-order status change on a voided order', async () => {
    const id = idOf(await place(A(), unpaidTakeOut()));
    await patch(A(), `/api/orders/${id}/void`, { reason: 'Mistake' });
    const res = await patch(A(), `/api/orders/${id}/status`, { order_status: 'completed' });
    expect([400, 409]).toContain(res.status);
    expect((await row(id)).order_status).not.toBe('completed');
  });

  it('refuses a date that does not exist, such as 30 February', async () => {
    expect((await api().get('/api/orders?date=2026-02-30').set(auth(A()))).status).toBe(400);
  });

  it('refuses a branch_id that is not a number when the owner lists orders', async () => {
    expect((await api().get('/api/orders?branch_id=abc').set(auth(s.tokens.owner))).status).toBe(400);
  });

  it('refuses a branch_id that is not a number when the owner places an order', async () => {
    const res = await place(s.tokens.owner, takeOut([adobo()], { branch_id: 'abc' }));
    expect(res.status).toBe(400);
  });
});
