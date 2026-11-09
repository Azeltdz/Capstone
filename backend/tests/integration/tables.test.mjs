import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { api, auth, pool, resetDatabase, seed, rows, count } from '../helpers/db.mjs';

let s;
beforeEach(async () => {
  await resetDatabase();
  s = await seed();
});
afterAll(() => pool.end());

const list = (token, branch) => api().get(`/api/branches/${branch}/tables`).set(auth(token));
const layout = (token, branch, body) => api().put(`/api/branches/${branch}/tables/layout`).set(auth(token)).send(body);
const release = (token, tableId) => api().post(`/api/tables/${tableId}/release`).set(auth(token));
const seat = (tableId, extra = {}) =>
  api().post('/api/orders').set(auth(s.tokens.cashierA)).send({
    order_type: 'dine-in', payment_method: 'cash', table_id: tableId, items: [{ item_id: s.items.tea, quantity: 1 }], ...extra,
  });
const activeNumbers = async (branch) =>
  (await rows('SELECT table_number FROM tables WHERE branch_id = $1 AND is_active ORDER BY 1', [branch])).map((r) => r.table_number);

describe('listing tables', () => {
  it("shows a cashier their branch's tables in order, and nobody else's", async () => {
    const res = await list(s.tokens.cashierA, s.branchA);
    expect(res.status).toBe(200);
    expect(res.body.map((t) => t.table_number)).toEqual([1, 2, 3]);
    expect(res.body.every((t) => t.status === 'available')).toBe(true);

    expect((await list(s.tokens.cashierA, s.branchB)).status).toBe(403);
    expect((await list(s.tokens.owner, s.branchB)).status).toBe(200);
    expect((await list(s.tokens.owner, 9999)).status).toBe(404);
    expect((await list(s.tokens.owner, 'abc')).status).toBe(400);
    expect((await api().get(`/api/branches/${s.branchA}/tables`)).status).toBe(401);
  });

  it('shows who is seated at an occupied table', async () => {
    await seat(s.tables.A2, { customer_name: 'Maria Santos', guest_count: 3 });
    const res = await list(s.tokens.cashierA, s.branchA);
    const table = res.body.find((t) => t.table_number === 2);
    expect(table).toMatchObject({ status: 'occupied', seated_customer: 'Maria Santos', seated_guests: 3 });
    expect(table.seated_transaction_id).toEqual(expect.any(Number));
    expect(res.body.find((t) => t.table_number === 1).seated_customer).toBeNull();
  });

  it('hides tables the owner removed', async () => {
    await pool.query('UPDATE tables SET is_active = false WHERE table_id = $1', [s.tables.A3]);
    expect((await list(s.tokens.cashierA, s.branchA)).body.map((t) => t.table_number)).toEqual([1, 2]);
  });
});

describe('clearing a table', () => {
  it('frees an occupied table, and clearing twice is harmless', async () => {
    await seat(s.tables.A1);
    const first = await release(s.tokens.cashierA, s.tables.A1);
    expect(first.status).toBe(200);
    expect(first.body.table.status).toBe('available');
    expect((await release(s.tokens.cashierA, s.tables.A1)).status).toBe(200);
    expect((await seat(s.tables.A1)).status).toBe(201); // free to seat again
  });

  it("will not let a cashier clear another branch's table", async () => {
    expect((await release(s.tokens.cashierA, s.tables.B1)).status).toBe(403);
    expect((await release(s.tokens.owner, s.tables.B1)).status).toBe(200);
  });

  it('rejects unknown, removed and malformed tables', async () => {
    expect((await release(s.tokens.cashierA, 99999)).status).toBe(404);
    expect((await release(s.tokens.cashierA, 'abc')).status).toBe(400);
    await pool.query('UPDATE tables SET is_active = false WHERE table_id = $1', [s.tables.A3]);
    expect((await release(s.tokens.cashierA, s.tables.A3)).status).toBe(404);
    expect((await api().post(`/api/tables/${s.tables.A1}/release`)).status).toBe(401);
  });
});

describe('the owner sets the table layout', () => {
  it('adds tables with their seats and keeps the branch count in step', async () => {
    const res = await layout(s.tokens.owner, s.branchA, {
      count: 5, capacities: [{ table_number: 1, guest_capacity: 2 }, { table_number: 5, guest_capacity: 8 }],
    });
    expect(res.status).toBe(200);
    expect(res.body.tables.map((t) => [t.table_number, t.guest_capacity])).toEqual([[1, 2], [2, 4], [3, 4], [4, 4], [5, 8]]);
    expect((await rows('SELECT table_count FROM branches WHERE branch_id = $1', [s.branchA]))[0].table_count).toBe(5);
  });

  it('retires tables when the count shrinks, keeping them in the database for old orders', async () => {
    await layout(s.tokens.owner, s.branchA, { count: 1 });
    expect(await activeNumbers(s.branchA)).toEqual([1]);
    expect(await count('tables', 'branch_id = $1', [s.branchA])).toBe(3); // retired, not deleted
    expect((await rows('SELECT table_count FROM branches WHERE branch_id = $1', [s.branchA]))[0].table_count).toBe(1);
  });

  it('brings retired tables back with the seats they had', async () => {
    await layout(s.tokens.owner, s.branchA, { count: 3, capacities: [{ table_number: 3, guest_capacity: 6 }] });
    await layout(s.tokens.owner, s.branchA, { count: 2 });
    const back = await layout(s.tokens.owner, s.branchA, { count: 3 });
    expect(back.body.tables.find((t) => t.table_number === 3)).toMatchObject({ guest_capacity: 6, status: 'available' });
  });

  it('will not remove a table that has guests, and changes nothing', async () => {
    await seat(s.tables.A3);
    const res = await layout(s.tokens.owner, s.branchA, { count: 1, capacities: [{ table_number: 1, guest_capacity: 9 }] });
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/Free table 3/);
    expect(await activeNumbers(s.branchA)).toEqual([1, 2, 3]);
    expect((await rows('SELECT guest_capacity FROM tables WHERE table_id = $1', [s.tables.A1]))[0].guest_capacity).toBe(4); // the seat change rolled back too
  });

  it('can clear the whole floor, and start a branch from nothing', async () => {
    expect((await layout(s.tokens.owner, s.branchA, { count: 0 })).body.tables).toEqual([]);
    expect((await layout(s.tokens.owner, s.branchA, { count: 2 })).body.tables).toHaveLength(2);
  });

  it('is for owners only, and validates its input', async () => {
    expect((await layout(s.tokens.cashierA, s.branchA, { count: 3 })).status).toBe(403);
    expect((await layout(s.tokens.owner, 9999, { count: 3 })).status).toBe(404);
    expect((await layout(s.tokens.owner, s.branchA, { count: 51 })).status).toBe(400);
    expect((await layout(s.tokens.owner, s.branchA, { count: -1 })).status).toBe(400);
    expect((await layout(s.tokens.owner, s.branchA, { count: 3, capacities: [{ table_number: 1, guest_capacity: 0 }] })).status).toBe(400);
    expect((await layout(s.tokens.owner, s.branchA, {})).status).toBe(400);
    expect(await activeNumbers(s.branchA)).toEqual([1, 2, 3]);
  });
});
