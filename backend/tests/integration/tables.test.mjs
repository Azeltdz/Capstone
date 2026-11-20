import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import {
  api, auth, pool, resetDatabase, seed, stockOf, ledgerMismatches, rows, count, msg, tableStatus,
} from '../helpers/db.mjs';

let s;
beforeEach(async () => {
  await resetDatabase();
  s = await seed(); // Branch A: tables 1 to 3. Branch B: tables 1 and 2. Every table seats 4.
});
afterAll(() => pool.end());

const A = () => s.tokens.cashierA;
const B = () => s.tokens.cashierB;
const OWNER = () => s.tokens.owner;

const place = (token, body) => api().post('/api/orders').set(auth(token)).send(body);
const adobo = (quantity = 1) => ({ item_id: s.items.adobo, quantity });
const dine = (token, table, extra = {}) =>
  place(token, { order_type: 'dine-in', table_id: table, guest_count: 2, items: [adobo()], ...extra });
const paidAt = (token, table, extra = {}) => dine(token, table, { payment_method: 'cash', ...extra });
const unpaidAt = (token, table, extra = {}) => dine(token, table, { payment_status: 'unpaid', ...extra });
const idOf = (res) => res.body.order.transaction_id;
const settle = (token, id) => api().patch(`/api/orders/${id}/payment`).set(auth(token)).send({ payment_method: 'cash' });
const voidIt = (token, id) => api().patch(`/api/orders/${id}/void`).set(auth(token)).send({ reason: 'Wrong order' });

const listTables = (token, branchId) => api().get(`/api/branches/${branchId}/tables`).set(auth(token));
const release = (token, tableId, body = {}) => api().post(`/api/tables/${tableId}/release`).set(auth(token)).send(body);
const layout = (token, branchId, body) => api().put(`/api/branches/${branchId}/tables/layout`).set(auth(token)).send(body);

const order = async (id) => (await rows('SELECT * FROM transactions WHERE transaction_id = $1', [id]))[0];
const tablesOf = (branchId) =>
  rows('SELECT table_id, table_number, guest_capacity, is_active, status FROM tables WHERE branch_id = $1 ORDER BY table_number', [branchId]);
const tableCount = async (branchId) => (await rows('SELECT table_count FROM branches WHERE branch_id = $1', [branchId]))[0].table_count;
const tile = async (token, branchId, tableId) => (await listTables(token, branchId)).body.find((t) => t.table_id === tableId);

describe("listing a branch's tables", () => {
  it('lists the active tables in number order, all free at first', async () => {
    const res = await listTables(A(), s.branchA);
    expect(res.status).toBe(200);
    expect(res.body.map((t) => t.table_number)).toEqual([1, 2, 3]);
    expect(res.body[0]).toMatchObject({
      table_id: s.tables.A1, branch_id: s.branchA, guest_capacity: 4, status: 'available',
      party_count: 0, seats_taken: 0, seats_left: 4, parties: [],
    });
  });

  it('shows a seated party with its guests, cashier, bill and payment status', async () => {
    const id = idOf(await unpaidAt(A(), s.tables.A1, { guest_count: 3, customer_name: 'Maria Santos' }));
    const t = await tile(A(), s.branchA, s.tables.A1);
    expect(t).toMatchObject({
      status: 'occupied', party_count: 1, seats_taken: 3, seats_left: 1, seated_guests: 3,
      seated_customer: 'Maria Santos', seated_cashier: 'Ana Cashier', seated_payment_status: 'unpaid',
      seated_order_status: 'pending', seated_transaction_id: id,
    });
    expect(Number(t.seated_total)).toBe(149);
    expect(t.parties).toHaveLength(1);
    expect(t.parties[0]).toMatchObject({
      transaction_id: id, guest_count: 3, payment_status: 'unpaid', order_status: 'pending', cashier_name: 'Ana Cashier', total_amount: 149,
    });
  });

  it('shows every party at a shared table, and the table counts as unpaid while any bill is open', async () => {
    const first = idOf(await unpaidAt(A(), s.tables.A1, { guest_count: 3 }));
    const second = idOf(await paidAt(A(), s.tables.A1, { guest_count: 1, join_table: true }));

    let t = await tile(A(), s.branchA, s.tables.A1);
    expect(t).toMatchObject({ party_count: 2, seats_taken: 4, seats_left: 0, seated_payment_status: 'unpaid' });
    expect(t.parties.map((p) => p.transaction_id)).toEqual([first, second]);

    expect((await settle(A(), first)).status).toBe(200);
    t = await tile(A(), s.branchA, s.tables.A1);
    expect(t.seated_payment_status).toBe('paid');
  });

  it('never reports negative seats, even when more guests than seats were seated', async () => {
    expect((await unpaidAt(A(), s.tables.A1, { guest_count: 6 })).status).toBe(201); // a warning in the app, not a block
    const t = await tile(A(), s.branchA, s.tables.A1);
    expect(t).toMatchObject({ seats_taken: 6, seats_left: 0 });
  });

  it('stops showing a party once it is voided or cleared', async () => {
    const voided = idOf(await unpaidAt(A(), s.tables.A1));
    await voidIt(A(), voided);
    expect(await tile(A(), s.branchA, s.tables.A1)).toMatchObject({ status: 'available', party_count: 0, parties: [] });

    const paid = idOf(await paidAt(A(), s.tables.A2));
    await release(A(), s.tables.A2, { transaction_id: paid });
    expect(await tile(A(), s.branchA, s.tables.A2)).toMatchObject({ status: 'available', party_count: 0 });
  });

  it('does not list a retired table', async () => {
    await pool.query('UPDATE tables SET is_active = false WHERE table_id = $1', [s.tables.A3]);
    expect((await listTables(A(), s.branchA)).body.map((t) => t.table_number)).toEqual([1, 2]);
  });

  it('keeps branches apart, but lets the owner see any branch', async () => {
    expect((await listTables(B(), s.branchA)).status).toBe(403);
    expect((await listTables(A(), s.branchB)).status).toBe(403);
    const owner = await listTables(OWNER(), s.branchB);
    expect(owner.status).toBe(200);
    expect(owner.body.map((t) => t.table_number)).toEqual([1, 2]);
    expect((await listTables(OWNER(), 99999)).status).toBe(404);
  });

  it('checks the request and the sign-in', async () => {
    expect((await listTables(A(), 'abc')).status).toBe(400);
    expect((await listTables(A(), 0)).status).toBe(400);
    expect((await api().get(`/api/branches/${s.branchA}/tables`)).status).toBe(401);
  });
});

describe('clearing a table', () => {
  it('clears a paid party: completes the order, frees the table, and does not touch stock', async () => {
    const id = idOf(await paidAt(A(), s.tables.A1));
    expect(await stockOf(s.inv.chickenA)).toBe(4.75);

    const res = await release(A(), s.tables.A1);
    expect(res.status).toBe(200);
    expect(res.body.table).toMatchObject({ table_id: s.tables.A1, status: 'available' });

    const o = await order(id);
    expect(o.cleared_at).not.toBeNull();
    expect(o.order_status).toBe('completed');
    // completing fires a database trigger, which must not deduct the ingredients a second time
    expect(await stockOf(s.inv.chickenA)).toBe(4.75);
    expect(await count('inventory_movements', `movement_type = 'sale'`)).toBe(2);
    expect(await ledgerMismatches()).toEqual([]);

    expect((await paidAt(A(), s.tables.A1)).status).toBe(201); // the table can be used again
  });

  it('refuses to clear a table while a bill is unpaid, and leaves everything as it was', async () => {
    const id = idOf(await unpaidAt(A(), s.tables.A1));
    const res = await release(A(), s.tables.A1);
    expect(res.status).toBe(409);
    expect(msg(res)).toMatch(/Settle payment/);
    expect(await tableStatus(s.tables.A1)).toBe('occupied');
    expect((await order(id)).cleared_at).toBeNull();
  });

  it('clears one party of a shared table at a time, and frees the table after the last one', async () => {
    const first = idOf(await paidAt(A(), s.tables.A1, { guest_count: 3 }));
    const second = idOf(await unpaidAt(A(), s.tables.A1, { guest_count: 1, join_table: true }));

    expect((await release(A(), s.tables.A1, { transaction_id: first })).status).toBe(200);
    expect(await tableStatus(s.tables.A1)).toBe('occupied'); // the second party is still there
    expect(await tile(A(), s.branchA, s.tables.A1)).toMatchObject({ party_count: 1, seats_taken: 1, seats_left: 3 });

    const blocked = await release(A(), s.tables.A1, { transaction_id: second });
    expect(blocked.status).toBe(409);

    await settle(A(), second);
    expect((await release(A(), s.tables.A1, { transaction_id: second })).status).toBe(200);
    expect(await tableStatus(s.tables.A1)).toBe('available');
  });

  it('clearing the whole table is all or nothing', async () => {
    const paid = idOf(await paidAt(A(), s.tables.A1, { guest_count: 2 }));
    const unpaid = idOf(await unpaidAt(A(), s.tables.A1, { guest_count: 2, join_table: true }));
    expect((await release(A(), s.tables.A1)).status).toBe(409);
    expect((await order(paid)).cleared_at).toBeNull(); // the paid party was not cleared either

    await settle(A(), unpaid);
    expect((await release(A(), s.tables.A1)).status).toBe(200);
    expect((await order(paid)).cleared_at).not.toBeNull();
    expect((await order(unpaid)).cleared_at).not.toBeNull();
    expect(await tableStatus(s.tables.A1)).toBe('available');
  });

  it('clearing an empty table is harmless', async () => {
    const res = await release(A(), s.tables.A1);
    expect(res.status).toBe(200);
    expect(res.body.table.status).toBe('available');
  });

  it('refuses a party that is not seated at this table, or was already cleared', async () => {
    const here = idOf(await paidAt(A(), s.tables.A1));
    const elsewhere = idOf(await paidAt(A(), s.tables.A2));
    const wrong = await release(A(), s.tables.A1, { transaction_id: elsewhere });
    expect(wrong.status).toBe(404);
    expect(msg(wrong)).toMatch(/not seated at this table/);

    expect((await release(A(), s.tables.A1, { transaction_id: here })).status).toBe(200);
    expect((await release(A(), s.tables.A1, { transaction_id: here })).status).toBe(404);
    expect((await release(A(), s.tables.A1, { transaction_id: 99999 })).status).toBe(404);
  });

  it('refuses a party id that is not a whole number', async () => {
    await paidAt(A(), s.tables.A1);
    expect((await release(A(), s.tables.A1, { transaction_id: 'abc' })).status).toBe(400);
    expect((await release(A(), s.tables.A1, { transaction_id: 1.5 })).status).toBe(400);
    expect(await tableStatus(s.tables.A1)).toBe('occupied');
  });

  it('clears a party only once when two cashiers tap Clear at the same moment', async () => {
    const id = idOf(await paidAt(A(), s.tables.A1));
    const results = await Promise.all([
      release(A(), s.tables.A1, { transaction_id: id }), release(A(), s.tables.A1, { transaction_id: id }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 404]);
    expect(await tableStatus(s.tables.A1)).toBe('available');
  });

  it('keeps branches apart and checks the table', async () => {
    await paidAt(A(), s.tables.A1);
    expect((await release(B(), s.tables.A1)).status).toBe(403);
    expect((await release(A(), 99999)).status).toBe(404);
    expect((await release(A(), 'abc')).status).toBe(400);
    expect((await api().post(`/api/tables/${s.tables.A1}/release`).send({})).status).toBe(401);

    await pool.query('UPDATE tables SET is_active = false WHERE table_id = $1', [s.tables.A3]);
    expect((await release(A(), s.tables.A3)).status).toBe(404);

    expect((await release(OWNER(), s.tables.A1)).status).toBe(200); // the owner may clear any branch
  });
});

describe('saving the table layout (owner)', () => {
  it('adds tables with their seats, defaulting to 4', async () => {
    const res = await layout(OWNER(), s.branchB, { count: 4, capacities: [{ table_number: 3, guest_capacity: 6 }] });
    expect(res.status).toBe(200);
    expect(res.body.tables.map((t) => [t.table_number, t.guest_capacity])).toEqual([[1, 4], [2, 4], [3, 6], [4, 4]]);
    expect(await tableCount(s.branchB)).toBe(4);
  });

  it('changes the seats of existing tables, even one that is occupied', async () => {
    await unpaidAt(A(), s.tables.A1, { guest_count: 2 });
    const res = await layout(OWNER(), s.branchA, { count: 3, capacities: [{ table_number: 1, guest_capacity: 8 }] });
    expect(res.status).toBe(200);
    expect(await tile(OWNER(), s.branchA, s.tables.A1)).toMatchObject({ guest_capacity: 8, seats_left: 6, status: 'occupied' });
  });

  it('retires tables when the count shrinks, keeping the rows and the order history', async () => {
    const id = idOf(await paidAt(A(), s.tables.A3));
    await release(A(), s.tables.A3, { transaction_id: id });

    const res = await layout(OWNER(), s.branchA, { count: 1 });
    expect(res.status).toBe(200);
    expect(res.body.tables.map((t) => t.table_number)).toEqual([1]);
    expect(await tableCount(s.branchA)).toBe(1);

    const all = await tablesOf(s.branchA);
    expect(all).toHaveLength(3); // never deleted
    expect(all.filter((t) => t.is_active)).toHaveLength(1);

    const old = await api().get(`/api/orders/${id}`).set(auth(OWNER()));
    expect(old.status).toBe(200);
    expect(old.body.table_number).toBe(3); // the old order still knows its table
  });

  it('brings a retired table back when the count grows again, with the same row', async () => {
    await layout(OWNER(), s.branchA, { count: 1 });
    const res = await layout(OWNER(), s.branchA, { count: 3 });
    expect(res.status).toBe(200);
    expect(res.body.tables.map((t) => t.table_id)).toEqual([s.tables.A1, s.tables.A2, s.tables.A3]);
    expect(res.body.tables.every((t) => t.status === 'available')).toBe(true);
    expect(await tablesOf(s.branchA)).toHaveLength(3);
  });

  it('refuses to remove an occupied table, and changes nothing', async () => {
    await unpaidAt(A(), s.tables.A2);
    await unpaidAt(A(), s.tables.A3);
    const res = await layout(OWNER(), s.branchA, { count: 1 });
    expect(res.status).toBe(409);
    expect(msg(res)).toMatch(/Free table (2, 3|3, 2) before removing them/);
    expect((await tablesOf(s.branchA)).filter((t) => t.is_active)).toHaveLength(3);
    expect(await tableCount(s.branchA)).toBe(3);
  });

  it('allows shrinking when only tables that stay are occupied', async () => {
    await unpaidAt(A(), s.tables.A1);
    expect((await layout(OWNER(), s.branchA, { count: 2 })).status).toBe(200);
    expect(await tableStatus(s.tables.A1)).toBe('occupied');
    expect((await tablesOf(s.branchA)).find((t) => t.table_number === 3).is_active).toBe(false);
  });

  it('can remove every table of a branch, and give a new branch its first tables', async () => {
    const empty = await layout(OWNER(), s.branchB, { count: 0 });
    expect(empty.status).toBe(200);
    expect(empty.body.tables).toEqual([]);
    expect(await tableCount(s.branchB)).toBe(0);

    const { rows: [c] } = await pool.query(`INSERT INTO branches (branch_name) VALUES ('Branch C') RETURNING branch_id`);
    const added = await layout(OWNER(), c.branch_id, { count: 3 });
    expect(added.status).toBe(200);
    expect(added.body.tables.map((t) => t.guest_capacity)).toEqual([4, 4, 4]);
  });

  it('ignores seat settings for tables beyond the count', async () => {
    const res = await layout(OWNER(), s.branchB, { count: 2, capacities: [{ table_number: 5, guest_capacity: 9 }] });
    expect(res.status).toBe(200);
    expect(await tablesOf(s.branchB)).toHaveLength(2);
  });

  it('stays consistent when two layout edits arrive at the same moment', async () => {
    const results = await Promise.all([layout(OWNER(), s.branchA, { count: 5 }), layout(OWNER(), s.branchA, { count: 2 })]);
    expect(results.map((r) => r.status)).toEqual([200, 200]);
    const active = (await tablesOf(s.branchA)).filter((t) => t.is_active).length;
    expect([2, 5]).toContain(active);
    expect(await tableCount(s.branchA)).toBe(active); // the branch's count always matches its real tables
  });

  it('rejects a layout that makes no sense, and changes nothing', async () => {
    const bad = async (body) => (await layout(OWNER(), s.branchA, body)).status;
    expect(await bad({})).toBe(400);
    for (const count of [-1, 51, 'abc', 2.5]) expect(await bad({ count })).toBe(400);
    expect(await bad({ count: 3, capacities: 'lots' })).toBe(400);
    expect(await bad({ count: 3, capacities: [{ table_number: 1, guest_capacity: 0 }] })).toBe(400);
    expect(await bad({ count: 3, capacities: [{ table_number: 1, guest_capacity: 51 }] })).toBe(400);
    expect(await bad({ count: 3, capacities: [{ table_number: 0, guest_capacity: 4 }] })).toBe(400);
    expect(await bad({ count: 3, capacities: Array.from({ length: 51 }, (_, i) => ({ table_number: (i % 50) + 1, guest_capacity: 4 })) })).toBe(400);
    expect((await layout(OWNER(), 'abc', { count: 3 })).status).toBe(400);
    expect((await layout(OWNER(), 99999, { count: 3 })).status).toBe(404);
    expect(await tableCount(s.branchA)).toBe(3);
  });

  it('is for the owner only', async () => {
    expect((await layout(A(), s.branchA, { count: 2 })).status).toBe(403);
    expect((await api().put(`/api/branches/${s.branchA}/tables/layout`).send({ count: 2 })).status).toBe(401);
    expect(await tableCount(s.branchA)).toBe(3);
  });
});

// These fail today. Each passes after the id limits are added (see the instructions that came with this file):
// the id rules have no upper limit, so a huge number reaches the database and becomes a 500 error.
describe('known gaps: each fails until the id limits are added', () => {
  it.fails('answers 400 for a branch id too large for the database', async () => {
    expect((await listTables(OWNER(), 3_000_000_000)).status).toBe(400);
    expect((await layout(OWNER(), 3_000_000_000, { count: 2 })).status).toBe(400);
  });

  it.fails('answers 400 for a table id too large for the database', async () => {
    expect((await release(A(), 3_000_000_000)).status).toBe(400);
  });

  it('answers 400 for a party id too large for the database', async () => {
    await paidAt(A(), s.tables.A1);
    expect((await release(A(), s.tables.A1, { transaction_id: 3_000_000_000 })).status).toBe(400);
  });
});