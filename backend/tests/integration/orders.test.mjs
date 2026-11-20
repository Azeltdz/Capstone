import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import {
  api, auth, pool, resetDatabase, seed, setStock, stockOf, ledgerMismatches, rows, count, msg, tableStatus,
} from '../helpers/db.mjs';

let s;
beforeEach(async () => {
  await resetDatabase();
  s = await seed();
});
afterAll(() => pool.end());

const place = (token, body) => api().post('/api/orders').set(auth(token)).send(body);
const takeOut = (items, extra = {}) => ({ order_type: 'take-out', payment_method: 'cash', items, ...extra });
const adobo = (quantity = 1, extra = {}) => ({ item_id: s.items.adobo, quantity, ...extra });
const sample = (quantity = 1, extra = {}) => ({ item_id: s.items.sample, quantity, ...extra }); // 280, no recipe
const dineIn = (token, table, extra = {}) =>
  place(token, { order_type: 'dine-in', payment_method: 'cash', table_id: table, guest_count: 2, items: [adobo()], ...extra });
const inTwoHours = () => new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();

describe('placing an order', () => {
  it('prices the order on the server, deducts stock by recipe, and writes the ledger', async () => {
    // the browser tries to cheat with its own prices and totals
    const res = await place(s.tokens.cashierA, takeOut([{ ...adobo(2), unit_price: 1 }], { total_amount: 1 }));

    expect(res.status).toBe(201);
    const { order } = res.body;
    expect(order.total_amount).toBe(298); // 2 x 149
    expect(order.items).toHaveLength(1);
    expect(order.items[0]).toMatchObject({
      item_id: s.items.adobo, item_name: 'Chicken Adobo', quantity: 2, unit_price: 149, subtotal: 298, note: null, pwd_applied: false,
    });
    expect(order).toMatchObject({
      branch_id: s.branchA, cashier_id: s.users.cashierA, status: 'paid', payment_status: 'paid', order_status: 'pending', table_id: null,
    });
    // the 12% VAT is inside the total, not added on top
    expect(order.vatable_sales + order.vat_amount).toBeCloseTo(298, 2);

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

  it('records that the stock was already deducted, so completing the order later cannot deduct it again', async () => {
    const { body } = await place(s.tokens.cashierA, takeOut([adobo()]));
    expect(await count('transaction_inventory_deductions', 'transaction_id = $1', [body.order.transaction_id])).toBe(1);
  });

  it('seats a dine-in party: occupies the table and keeps the customer details', async () => {
    const res = await place(s.tokens.cashierA, {
      order_type: 'dine-in', payment_method: 'gcash', payment_reference: '1234567890123', table_id: s.tables.A1,
      customer_name: 'Maria Santos', guest_count: 3, items: [adobo()],
    });
    expect(res.status).toBe(201);
    expect(res.body.order).toMatchObject({ table_id: s.tables.A1, table_number: 1, customer_name: 'Maria Santos', guest_count: 3 });
    expect(await tableStatus(s.tables.A1)).toBe('occupied');
    expect(await tableStatus(s.tables.A2)).toBe('available');
  });

  it('saves item notes, merging repeated lines of the same dish', async () => {
    const res = await place(s.tokens.cashierA, takeOut([adobo(1, { note: 'leg part' }), adobo(2, { note: 'no onions' }), adobo(1, { note: 'leg part' })]));
    expect(res.status).toBe(201);
    expect(res.body.order.items).toHaveLength(1);
    expect(res.body.order.items[0].quantity).toBe(4);
    expect(res.body.order.items[0].note).toBe('leg part; no onions'); // each distinct note once
    expect(await stockOf(s.inv.chickenA)).toBe(4);
  });

  it('deducts nothing for an item with no recipe', async () => {
    const res = await place(s.tokens.cashierA, takeOut([{ item_id: s.items.tea, quantity: 3 }]));
    expect(res.status).toBe(201);
    expect(res.body.order.total_amount).toBe(135);
    expect(await count('inventory_movements', `movement_type = 'sale'`)).toBe(0);
    expect(await stockOf(s.inv.chickenA)).toBe(5);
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

describe('pay later', () => {
  it('saves an unpaid order with no payment method, and still deducts stock', async () => {
    const res = await place(s.tokens.cashierA, { order_type: 'take-out', payment_status: 'unpaid', items: [adobo()] });
    expect(res.status).toBe(201);
    expect(res.body.order).toMatchObject({
      status: 'unpaid', payment_status: 'unpaid', order_status: 'pending', payment_method: null, paid_at: null, amount_tendered: null,
    });
    expect(await stockOf(s.inv.chickenA)).toBe(4.75); // the kitchen cooks before the bill is paid
  });

  it('keeps a dine-in table occupied while the bill is open', async () => {
    const res = await dineIn(s.tokens.cashierA, s.tables.A1, { payment_status: 'unpaid', payment_method: undefined });
    expect(res.status).toBe(201);
    expect(res.body.order.status).toBe('unpaid');
    expect(await tableStatus(s.tables.A1)).toBe('occupied');
  });

  it('marks a paid order with the time it was paid', async () => {
    const res = await place(s.tokens.cashierA, takeOut([adobo()]));
    expect(res.body.order.paid_at).toBeTruthy();
  });

  it('refuses mixed-up payment details', async () => {
    const unpaid = { order_type: 'take-out', payment_status: 'unpaid', items: [adobo()] };
    expect((await place(s.tokens.cashierA, { ...unpaid, payment_method: 'cash' })).status).toBe(400);
    expect((await place(s.tokens.cashierA, { ...unpaid, amount_tendered: 500 })).status).toBe(400);
    expect((await place(s.tokens.cashierA, { ...unpaid, payment_reference: '1234567890123' })).status).toBe(400);
    expect((await place(s.tokens.cashierA, { ...unpaid, payment_status: 'later' })).status).toBe(400);
    expect(await count('transactions')).toBe(0);
  });
});

describe('cash payment', () => {
  it('saves the cash received and works out the change', async () => {
    const res = await place(s.tokens.cashierA, takeOut([adobo(2)], { amount_tendered: 500 }));
    expect(res.status).toBe(201);
    expect(res.body.order.amount_tendered).toBe(500);
    expect(res.body.order.change_amount).toBe(202);
    expect((await rows('SELECT amount_tendered FROM transactions'))[0].amount_tendered).toBe('500.00');
  });

  it('accepts exact cash, with no change', async () => {
    const res = await place(s.tokens.cashierA, takeOut([adobo(2)], { amount_tendered: 298 }));
    expect(res.status).toBe(201);
    expect(res.body.order.change_amount).toBe(0);
  });

  it('refuses less cash than the total, and changes nothing', async () => {
    const res = await place(s.tokens.cashierA, takeOut([adobo(2)], { amount_tendered: 100 }));
    expect(res.status).toBe(400);
    expect(msg(res)).toMatch(/Cash received/);
    expect(await count('transactions')).toBe(0);
    expect(await stockOf(s.inv.chickenA)).toBe(5);
  });

  it('refuses cash amounts that are not a sensible peso amount', async () => {
    for (const amount_tendered of [0, -5, 298.004, '500', 10_000_000]) {
      expect((await place(s.tokens.cashierA, takeOut([adobo(2)], { amount_tendered }))).status).toBe(400);
    }
  });

  it('refuses cash received on a GCash payment', async () => {
    const res = await place(s.tokens.cashierA, takeOut([adobo()], { payment_method: 'gcash', payment_reference: '1234567890123', amount_tendered: 500 }));
    expect(res.status).toBe(400);
  });
});

describe('GCash payment', () => {
  const gcash = (reference, extra = {}) =>
    place(s.tokens.cashierA, takeOut([adobo()], { payment_method: 'gcash', payment_reference: reference, ...extra }));

  it('saves a 13-digit reference, ignoring spaces and dashes', async () => {
    const res = await gcash('1234 567 890123');
    expect(res.status).toBe(201);
    expect(res.body.order.payment_reference).toBe('1234567890123');
    expect((await gcash('9999-999-999999')).body.order.payment_reference).toBe('9999999999999');
  });

  it('refuses a reference that is not exactly 13 digits', async () => {
    for (const bad of ['123456789012', '12345678901234', 'ABCDEFGHIJKLM', '']) {
      expect((await gcash(bad)).status).toBe(400);
    }
    expect((await place(s.tokens.cashierA, takeOut([adobo()], { payment_method: 'gcash' }))).status).toBe(400); // none at all
    expect(await count('transactions')).toBe(0);
  });

  it('refuses a reference that was already used, and gives the stock back', async () => {
    expect((await gcash('1234567890123')).status).toBe(201);
    const second = await gcash('1234567890123');
    expect(second.status).toBe(400);
    expect(msg(second)).toMatch(/already used/);
    expect(await count('transactions')).toBe(1);
    expect(await stockOf(s.inv.chickenA)).toBe(4.75);
    expect(await ledgerMismatches()).toEqual([]);
  });

  it('records a photo payment without a reference number', async () => {
    const res = await gcash(undefined, { proof_method: 'photo' });
    expect(res.status).toBe(201);
    expect(res.body.order.payment_reference).toBeNull();
    expect((await gcash('1234567890123', { proof_method: 'photo' })).status).toBe(400); // not both
    expect((await gcash(undefined, { proof_method: 'carrier-pigeon' })).status).toBe(400);
  });

  it('refuses a reference on a cash payment', async () => {
    const res = await place(s.tokens.cashierA, takeOut([adobo()], { payment_reference: '1234567890123' }));
    expect(res.status).toBe(400);
  });
});

describe('VAT and the PWD discount', () => {
  it('applies the exemption and 20% discount to ticked dishes only (workflow example)', async () => {
    // Chicken Adobo 149 for a regular guest, Sample Dish 280 for the PWD
    const res = await place(s.tokens.cashierA, takeOut([adobo(1), sample(1, { pwd: true })], {
      pwd: { name: 'Juan Dela Cruz', id_number: 'PWD-1234/AB' },
    }));
    expect(res.status).toBe(201);
    const o = res.body.order;
    expect(o).toMatchObject({
      subtotal_amount: 429, vat_exempt_sales: 250, pwd_discount: 50, total_amount: 349,
      pwd_name: 'Juan Dela Cruz', pwd_id_number: 'PWD-1234/AB',
    });
    expect(o.vatable_sales).toBeCloseTo(133.04, 2);
    expect(o.vat_amount).toBeCloseTo(15.96, 2);
    expect(o.items.find((i) => i.item_id === s.items.sample).pwd_applied).toBe(true);
    expect(o.items.find((i) => i.item_id === s.items.adobo).pwd_applied).toBe(false);
  });

  it('gives no discount when the PWD box is on but no dish is ticked, and keeps no PWD details', async () => {
    const res = await place(s.tokens.cashierA, takeOut([adobo(2)], { pwd: { name: 'Nobody', id_number: '123' } }));
    expect(res.status).toBe(201);
    expect(res.body.order).toMatchObject({ pwd_discount: 0, total_amount: 298, pwd_name: null, pwd_id_number: null });
  });

  it('only discounts a merged dish when every line of it was ticked', async () => {
    const res = await place(s.tokens.cashierA, takeOut([adobo(1, { pwd: true }), adobo(1)]));
    expect(res.status).toBe(201);
    expect(res.body.order.pwd_discount).toBe(0);
    expect(res.body.order.items[0].pwd_applied).toBe(false);
  });

  it('refuses PWD details that do not look right', async () => {
    const withPwd = (pwd) => place(s.tokens.cashierA, takeOut([adobo(1, { pwd: true })], { pwd }));
    expect((await withPwd({ name: 'x'.repeat(101) })).status).toBe(400);
    expect((await withPwd({ id_number: 'AB#12' })).status).toBe(400);
    expect((await withPwd({ id_number: 'x'.repeat(51) })).status).toBe(400);
    expect((await place(s.tokens.cashierA, takeOut([adobo(1, { pwd: 'yes' })]))).status).toBe(400);
    expect((await place(s.tokens.cashierA, takeOut([adobo()], { pwd: 'nope' }))).status).toBe(400);
  });
});

describe('container add-ons', () => {
  it('charges the server price for each container and saves them with the order', async () => {
    const res = await place(s.tokens.cashierA, takeOut([adobo()], {
      containers: [{ code: 'RE750', quantity: 2 }, { code: 'RE1600', quantity: 1 }],
    }));
    expect(res.status).toBe(201);
    const o = res.body.order;
    expect(o.container_fee).toBe(35); // 2 x 10 + 15
    expect(o.total_amount).toBe(184); // 149 + 35
    expect(o.containers).toEqual(expect.arrayContaining([
      { size_code: 'RE750', label: 'Ra750', unit_price: 10, quantity: 2 },
      { size_code: 'RE1600', label: 'Ra1600', unit_price: 15, quantity: 1 },
    ]));
    expect(await count('transaction_containers')).toBe(2);
  });

  it('never gives the PWD discount on containers (workflow example comes to 369)', async () => {
    const res = await place(s.tokens.cashierA, takeOut([adobo(1), sample(1, { pwd: true })], {
      pwd: { name: 'Juan', id_number: '1' }, containers: [{ code: 'RE750', quantity: 2 }],
    }));
    expect(res.status).toBe(201);
    expect(res.body.order).toMatchObject({ container_fee: 20, pwd_discount: 50, subtotal_amount: 449, total_amount: 369 });
    expect(res.body.order.vat_amount).toBeCloseTo(18.1, 2); // 15.96 on the food + 2.14 inside the fee
  });

  it('refuses unknown, repeated, out-of-range and switched-off sizes', async () => {
    const withContainers = (containers) => place(s.tokens.cashierA, takeOut([adobo()], { containers }));
    expect((await withContainers([{ code: 'RA999', quantity: 1 }])).status).toBe(400);
    expect((await withContainers([{ code: 're750', quantity: 1 }])).status).toBe(400);
    expect((await withContainers([{ code: 'RE750', quantity: 0 }])).status).toBe(400);
    expect((await withContainers([{ code: 'RE750', quantity: 100 }])).status).toBe(400);
    expect((await withContainers([{ code: 'RE750', quantity: 1 }, { code: 'RE750', quantity: 2 }])).status).toBe(400);
    expect((await withContainers('RE750')).status).toBe(400);
    await pool.query(`UPDATE container_sizes SET is_active = false WHERE code = 'RE500'`);
    const off = await withContainers([{ code: 'RE500', quantity: 1 }]);
    expect(off.status).toBe(400);
    expect(msg(off)).toMatch(/not available/);
    expect(await count('transactions')).toBe(0);
  });
});

describe('delivery and pickup', () => {
  const delivery = (extra = {}) => ({
    fulfilment: 'delivery', phone: '09171234567', email: 'maria@example.com', province: 'Rizal',
    city_municipality: 'Antipolo City', barangay: 'San Roque', street: '12 Test St', zip_code: '1870',
    delivery_fee: 50, requested_at: inTwoHours(), ...extra,
  });
  const orderDelivery = (d, extra = {}) =>
    place(s.tokens.cashierA, { order_type: 'delivery', payment_method: 'cash', items: [adobo()], delivery: d, ...extra });

  it('adds the delivery fee to the bill and saves the delivery details', async () => {
    const res = await orderDelivery(delivery());
    expect(res.status).toBe(201);
    expect(res.body.order).toMatchObject({ delivery_fee: 50, total_amount: 199 });
    expect(res.body.order.delivery).toMatchObject({ fulfilment: 'delivery', phone: '09171234567', province: 'Rizal', zip_code: '1870' });
    expect(await count('delivery_details')).toBe(1);
  });

  it('stores a +63 number in the local 09 form', async () => {
    const res = await orderDelivery(delivery({ phone: '+63 917 123 4567' }));
    expect(res.status).toBe(201);
    expect(res.body.order.delivery.phone).toBe('09171234567');
  });

  it('pickup has no address and no fee', async () => {
    const res = await orderDelivery({ fulfilment: 'pickup', phone: '09171234567', requested_at: inTwoHours() });
    expect(res.status).toBe(201);
    expect(res.body.order.total_amount).toBe(149);
    expect(res.body.order.delivery).toMatchObject({ fulfilment: 'pickup', street: null, province: null });
    expect((await orderDelivery({ fulfilment: 'pickup', phone: '09171234567', requested_at: inTwoHours(), delivery_fee: 30 })).status).toBe(400);
  });

  it('refuses incomplete or impossible delivery details', async () => {
    const bad = async (d) => (await orderDelivery(d)).status;
    expect(await bad(undefined)).toBe(400); // a delivery order needs its details
    expect(await bad(delivery({ phone: '0917' }))).toBe(400);
    expect(await bad(delivery({ email: 'not-an-email' }))).toBe(400);
    expect(await bad(delivery({ province: 'Atlantis' }))).toBe(400);
    expect(await bad(delivery({ zip_code: '12' }))).toBe(400);
    expect(await bad(delivery({ street: '' }))).toBe(400);
    expect(await bad(delivery({ barangay: undefined }))).toBe(400);
    expect(await bad(delivery({ delivery_fee: -1 }))).toBe(400);
    expect(await bad(delivery({ delivery_fee: 10.005 }))).toBe(400);
    expect(await bad(delivery({ requested_at: new Date(Date.now() - 3600_000).toISOString() }))).toBe(400);
    expect(await bad(delivery({ requested_at: new Date(Date.now() + 40 * 86400_000).toISOString() }))).toBe(400);
    expect(await bad(delivery({ requested_at: 'tomorrow' }))).toBe(400);
    expect(await bad(delivery({ fulfilment: 'drone' }))).toBe(400);
    expect(await count('transactions')).toBe(0);
  });

  it('refuses delivery details on an order that is not a delivery', async () => {
    const res = await place(s.tokens.cashierA, takeOut([adobo()], { delivery: delivery() }));
    expect(res.status).toBe(400);
    expect(msg(res)).toMatch(/only for delivery orders/);
  });
});

describe('sharing a table', () => {
  it('refuses a second party at a seated table unless it asks to share', async () => {
    expect((await dineIn(s.tokens.cashierA, s.tables.A1)).status).toBe(201);
    const second = await dineIn(s.tokens.cashierA, s.tables.A1);
    expect(second.status).toBe(409);
    expect(msg(second)).toMatch(/already occupied/);
  });

  it('lets parties share while seats are free, then says the table is full', async () => {
    expect((await dineIn(s.tokens.cashierA, s.tables.A1, { guest_count: 3 })).status).toBe(201); // 1 seat left of 4

    const tooMany = await dineIn(s.tokens.cashierA, s.tables.A1, { guest_count: 2, join_table: true });
    expect(tooMany.status).toBe(400);
    expect(msg(tooMany)).toMatch(/Only 1 seat left/);

    expect((await dineIn(s.tokens.cashierA, s.tables.A1, { guest_count: 1, join_table: true })).status).toBe(201);
    expect(await count('transactions', 'table_id = $1', [s.tables.A1])).toBe(2);

    const full = await dineIn(s.tokens.cashierA, s.tables.A1, { guest_count: 1, join_table: true });
    expect(full.status).toBe(400);
    expect(msg(full)).toMatch(/table is full/);
    expect(await tableStatus(s.tables.A1)).toBe('occupied');
  });

  it('refuses join_table that is not true or false', async () => {
    expect((await dineIn(s.tokens.cashierA, s.tables.A1, { join_table: 'yes' })).status).toBe(400);
  });
});

describe('an order that cannot be fulfilled changes nothing', () => {
  const snapshot = async () => ({
    stock: await stockOf(s.inv.chickenA),
    soy: await stockOf(s.inv.soyA),
    orders: await count('transactions'),
    lines: await count('transaction_items'),
    ledger: await count('inventory_movements'),
    deductions: await count('transaction_inventory_deductions'),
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
    expect((await dineIn(s.tokens.cashierA, s.tables.A1)).status).toBe(201);
    const before = await snapshot();
    const second = await dineIn(s.tokens.cashierA, s.tables.A1);
    expect(second.status).toBe(409);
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
    expect((await dineIn(s.tokens.cashierA, s.tables.B1)).status).toBe(404);
    await pool.query('UPDATE tables SET is_active = false WHERE table_id = $1', [s.tables.A2]);
    expect((await dineIn(s.tokens.cashierA, s.tables.A2)).status).toBe(404);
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
    expect(await bad(takeOut([adobo()], { table_id: s.tables.A1 }))).toBe(400); // table on a take-out
    expect(await bad(takeOut([adobo()], { guest_count: 0 }))).toBe(400);
    expect(await bad(takeOut([adobo()], { customer_name: 'x'.repeat(101) }))).toBe(400);
    expect(await count('transactions')).toBe(0);
  });

  it('checks the length and characters of names and notes', async () => {
    expect(await bad(takeOut([adobo()], { customer_name: 'x'.repeat(100) }))).toBe(201);
    expect(await bad(takeOut([adobo()], { customer_name: '<script>' }))).toBe(400);
    expect(await bad(takeOut([adobo(1, { note: 'x'.repeat(120) })]))).toBe(201);
    expect(await bad(takeOut([adobo(1, { note: 'x'.repeat(121) })]))).toBe(400);
    expect(await bad(takeOut([adobo(1, { note: 'no <onions>' })]))).toBe(400);
  });

  it('only accepts the payment methods the restaurant takes', async () => {
    expect(await bad(takeOut([adobo()], { payment_method: 'bitcoin' }))).toBe(400);
    expect(await bad(takeOut([adobo()], { payment_method: 'x'.repeat(40) }))).toBe(400);
    expect(await bad(takeOut([adobo()], { payment_method: '' }))).toBe(400);
    expect(await bad(takeOut([adobo()], { payment_method: 'gcash', payment_reference: '1234567890123' }))).toBe(201);
  });

  it('rejects absurd quantities instead of crashing the database', async () => {
    expect(await bad(takeOut([{ item_id: s.items.tea, quantity: 100 }]))).toBe(400);
    expect(await bad(takeOut([{ item_id: s.items.tea, quantity: 10_000_000 }]))).toBe(400);
    expect(await bad(takeOut([{ item_id: s.items.tea, quantity: 3_000_000_000 }]))).toBe(400);
    expect(await count('transactions')).toBe(0);
  });

  it('rejects ids that are not whole numbers or are too large for the database', async () => {
    expect(await bad(takeOut([{ item_id: 3_000_000_000, quantity: 1 }]))).toBe(400);
    expect(await bad(takeOut([{ item_id: -1, quantity: 1 }]))).toBe(400);
    expect(await bad({ order_type: 'dine-in', payment_method: 'cash', table_id: 'abc', items: [adobo()] })).toBe(400);
    expect(await bad({ order_type: 'dine-in', payment_method: 'cash', table_id: 3_000_000_000, items: [adobo()] })).toBe(400);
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

    const pending = [place(s.tokens.cashierA, takeOut([adobo()])), place(s.tokens.cashierA, takeOut([adobo()]))];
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
    const results = await Promise.all([
      dineIn(s.tokens.cashierA, s.tables.A3), dineIn(s.tokens.cashierA, s.tables.A3), dineIn(s.tokens.cashierA, s.tables.A3),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    expect(await count('transactions')).toBe(1);
    expect(await stockOf(s.inv.chickenA)).toBe(4.75); // the losers' stock was given back
    expect(await ledgerMismatches()).toEqual([]);
  });

  it('accepts the same GCash reference on only one of two simultaneous orders', async () => {
    const pay = () => place(s.tokens.cashierA, takeOut([adobo()], { payment_method: 'gcash', payment_reference: '5555555555555' }));
    const results = await Promise.all([pay(), pay()]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 400]);
    expect(await count('transactions')).toBe(1);
    expect(await stockOf(s.inv.chickenA)).toBe(4.75);
    expect(await ledgerMismatches()).toEqual([]);
  });

  it('keeps the ledger balanced after a burst of mixed orders', async () => {
    const results = await Promise.all(Array.from({ length: 8 }, (_, i) => place(s.tokens.cashierA, takeOut([adobo(1 + (i % 2))]))));
    expect(results.every((r) => r.status === 201)).toBe(true);
    expect(await stockOf(s.inv.chickenA)).toBe(5 - 0.25 * 12); // 4 x 1 + 4 x 2 = 12 servings
    expect(await ledgerMismatches()).toEqual([]);
  });
});
