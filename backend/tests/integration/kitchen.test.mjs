import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import {
  api, auth, pool, resetDatabase, seed, PASSWORD, rows, msg, stockOf, setStock, ledgerMismatches,
  manilaTime, setHours, clearUserCache,
} from '../helpers/db.mjs';
import { requireSrc } from '../helpers/native.mjs';

const { resetAccountLimit } = requireSrc('routes/authRoutes');
const NAMES = ['owner', 'cashier_a', 'kitchen_a', 'kitchen_b'];
const KITCHEN_PERMISSIONS = ['inventory:view', 'inventory:restock', 'inventory:spoilage', 'inventory:count', 'shopping:view'];

let s;
beforeEach(async () => {
  await resetDatabase();
  s = await seed();
  NAMES.forEach((n) => resetAccountLimit(n));
});
afterAll(() => pool.end());

const login = (user_name, password, portal) => api().post('/api/auth/login').send({ user_name, password, portal });
const move = (token, inventoryId, body) => api().post(`/api/inventory/${inventoryId}/movements`).set(auth(token)).send(body);
const kitchenA = () => auth(s.tokens.kitchenA);
const lastMovement = async (inventoryId) =>
  (await rows(
    `SELECT movement_type, quantity_delta::float AS delta, quantity_after::float AS after, performed_by
       FROM inventory_movements WHERE inventory_id = $1 ORDER BY movement_id DESC LIMIT 1`,
    [inventoryId]
  ))[0];

describe('signing in as kitchen staff', () => {
  it('signs a kitchen account in on the kitchen page with its permission list', async () => {
    const res = await login('kitchen_a', PASSWORD, 'kitchen');
    expect(res.status).toBe(200);
    expect(res.body.user).toEqual({
      user_id: s.users.kitchenA, full_name: 'Karl Kitchen', user_name: 'kitchen_a', role: 'kitchen',
      branch_id: s.branchA, must_change_password: false, permissions: KITCHEN_PERMISSIONS,
    });
    expect(JSON.stringify(res.body)).not.toMatch(/\$2[aby]\$/);
  });

  it('gives the same answer as a wrong password when the page is wrong', async () => {
    const wrong = await login('kitchen_a', 'wrong-password', 'kitchen');
    for (const portal of ['cashier', 'owner']) {
      const res = await login('kitchen_a', PASSWORD, portal);
      expect(res.status).toBe(401);
      expect(res.body).toEqual(wrong.body);
    }
  });

  it('refuses a kitchen account whose branch is closed, and signs out one already in', async () => {
    expect((await api().get('/api/auth/me').set(kitchenA())).status).toBe(200);
    await pool.query('UPDATE branches SET is_active = false WHERE branch_id = $1', [s.branchA]);
    clearUserCache();

    const signedIn = await api().get('/api/auth/me').set(kitchenA());
    expect(signedIn.status).toBe(401);
    expect(signedIn.body.code).toBe('BRANCH_INACTIVE');

    const fresh = await login('kitchen_a', PASSWORD, 'kitchen');
    expect(fresh.status).toBe(403);
    expect(fresh.body.code).toBe('BRANCH_INACTIVE');
  });

  it('refuses a kitchen account with no branch', async () => {
    await pool.query(`UPDATE users SET branch_id = NULL WHERE user_name = 'kitchen_a'`);
    const res = await login('kitchen_a', PASSWORD, 'kitchen');
    expect(res.status).toBe(403);
    expect(res.body.message).toMatch(/No branch is assigned/);
  });
});

describe('what a kitchen account can reach (deny by default)', () => {
  const DENIED = [
    ['get', '/api/orders'], ['post', '/api/orders'], ['patch', '/api/orders/1/void'],
    ['get', '/api/menu-items'], ['get', '/api/transactions'], ['get', '/api/transactions/summary'],
    ['get', '/api/analytics/dashboard'], ['get', '/api/analytics/insights'], ['get', '/api/analytics/procurement'],
    ['get', '/api/staff'], ['post', '/api/staff'], ['get', '/api/expenses'], ['post', '/api/expenses'],
    ['get', '/api/branches/summary'], ['get', '/api/branches/1/tables'],
    ['get', '/api/inventory'], ['get', '/api/inventory/low-stock'],
  ];

  it.each(DENIED)('refuses %s %s', async (method, url) => {
    const res = await api()[method](url).set(kitchenA());
    expect(res.status).toBe(403);
  });

  it('shows only its own branch in the branch list', async () => {
    const res = await api().get('/api/branches').set(kitchenA());
    expect(res.status).toBe(200);
    expect(res.body.map((b) => b.branch_id)).toEqual([s.branchA]);
  });

  it('cannot create, edit or delete stock records', async () => {
    const create = await api().post(`/api/branches/${s.branchA}/inventory`).set(kitchenA())
      .send({ ingredient_id: s.ingredients.salt, reorder_threshold: 1 });
    const edit = await api().put(`/api/inventory/${s.inv.chickenA}`).set(kitchenA()).send({ reorder_threshold: 9 });
    const del = await api().delete(`/api/inventory/${s.inv.chickenA}`).set(kitchenA());
    for (const res of [create, edit, del]) expect(res.status).toBe(403);
  });
});

describe('inventory for kitchen', () => {
  it('lists its own branch without any cost field', async () => {
    const res = await api().get(`/api/branches/${s.branchA}/inventory`).set(kitchenA());
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(3);
    expect(res.body.every((r) => r.branch_id === s.branchA)).toBe(true);
    expect(JSON.stringify(res.body)).not.toMatch(/unit_cost/);
  });

  it('still gives the owner the cost field', async () => {
    const res = await api().get(`/api/branches/${s.branchA}/inventory`).set(auth(s.tokens.owner));
    expect(res.body[0]).toHaveProperty('unit_cost');
  });

  it('refuses another branch', async () => {
    expect((await api().get(`/api/branches/${s.branchB}/inventory`).set(kitchenA())).status).toBe(403);
    expect((await api().get(`/api/branches/${s.branchB}/inventory/low-stock`).set(kitchenA())).status).toBe(403);
  });

  it('shows low stock for its own branch', async () => {
    await setStock(s.inv.chickenA, 1);
    const res = await api().get(`/api/branches/${s.branchA}/inventory/low-stock`).set(kitchenA());
    expect(res.status).toBe(200);
    expect(res.body.map((r) => r.ingredient_name)).toContain('Chicken Thigh');
  });
});

describe('recording stock as kitchen', () => {
  it('records a delivery and keeps the ledger honest', async () => {
    const res = await move(s.tokens.kitchenA, s.inv.chickenA, { type: 'restock', quantity: 2, unit: 'kg' });
    expect(res.status).toBe(201);
    expect(await stockOf(s.inv.chickenA)).toBe(7);
    expect(await lastMovement(s.inv.chickenA)).toEqual({
      movement_type: 'restock', delta: 2, after: 7, performed_by: s.users.kitchenA,
    });
    expect(await ledgerMismatches()).toEqual([]);
  });

  it('converts grams to kilograms', async () => {
    const res = await move(s.tokens.kitchenA, s.inv.chickenA, { type: 'restock', quantity: 500, unit: 'g' });
    expect(res.status).toBe(201);
    expect(await stockOf(s.inv.chickenA)).toBe(5.5);
  });

  it('needs a reason for spoilage, then removes the stock', async () => {
    const noReason = await move(s.tokens.kitchenA, s.inv.chickenA, { type: 'spoilage', quantity: 1, unit: 'kg' });
    expect(noReason.status).toBe(400);
    expect(msg(noReason)).toMatch(/reason/i);
    expect(await stockOf(s.inv.chickenA)).toBe(5);

    const ok = await move(s.tokens.kitchenA, s.inv.chickenA, { type: 'spoilage', quantity: 1, unit: 'kg', reason: 'Dropped on the floor' });
    expect(ok.status).toBe(201);
    expect(await stockOf(s.inv.chickenA)).toBe(4);
  });

  it('cannot remove more than is on hand', async () => {
    const res = await move(s.tokens.kitchenA, s.inv.chickenA, { type: 'spoilage', quantity: 99, unit: 'kg', reason: 'Fridge failure' });
    expect(res.status).toBe(400);
    expect(msg(res)).toMatch(/on hand/i);
    expect(await stockOf(s.inv.chickenA)).toBe(5);
  });

  it('sets the stock to a counted total, with a reason', async () => {
    const noReason = await move(s.tokens.kitchenA, s.inv.chickenA, { type: 'adjustment', quantity: 3, unit: 'kg' });
    expect(noReason.status).toBe(400);

    const ok = await move(s.tokens.kitchenA, s.inv.chickenA, { type: 'adjustment', quantity: 3, unit: 'kg', reason: 'Weekly count' });
    expect(ok.status).toBe(201);
    expect(await stockOf(s.inv.chickenA)).toBe(3);
    expect(await lastMovement(s.inv.chickenA)).toMatchObject({ movement_type: 'adjustment', delta: -2 });
    expect(await ledgerMismatches()).toEqual([]);
  });

  it('cannot touch another branch\u2019s stock', async () => {
    const res = await move(s.tokens.kitchenA, s.inv.chickenB, { type: 'restock', quantity: 2, unit: 'kg' });
    expect(res.status).toBe(404);
    expect(await stockOf(s.inv.chickenB)).toBe(5);
  });

  it('still lets the owner record stock anywhere', async () => {
    const res = await move(s.tokens.owner, s.inv.chickenB, { type: 'restock', quantity: 1, unit: 'kg' });
    expect(res.status).toBe(201);
    expect(await stockOf(s.inv.chickenB)).toBe(6);
  });

  it('keeps a cashier out of stock changes', async () => {
    const res = await move(s.tokens.cashierA, s.inv.chickenA, { type: 'restock', quantity: 1, unit: 'kg' });
    expect(res.status).toBe(403);
  });
});

describe('stock history for kitchen', () => {
  it('shows who made each change on its own branch', async () => {
    await move(s.tokens.kitchenA, s.inv.chickenA, { type: 'restock', quantity: 1, unit: 'kg' });
    const res = await api().get(`/api/inventory/${s.inv.chickenA}/movements`).set(kitchenA());
    expect(res.status).toBe(200);
    expect(res.body.rows[0]).toMatchObject({ movement_type: 'restock', performed_by_name: 'Karl Kitchen' });
  });

  it('refuses the history of another branch', async () => {
    expect((await api().get(`/api/inventory/${s.inv.chickenB}/movements`).set(kitchenA())).status).toBe(404);
  });
});

describe('shopping list and stock cover', () => {
  it('returns quantities for its own branch and never a price', async () => {
    const res = await api().get('/api/kitchen/shopping-list').set(kitchenA());
    expect(res.status).toBe(200);
    expect(typeof res.body.horizon_days).toBe('number');
    expect(Array.isArray(res.body.items)).toBe(true);
    expect(JSON.stringify(res.body)).not.toMatch(/cost|price/i);
  });

  it('returns days of cover for its own branch only', async () => {
    const res = await api().get('/api/kitchen/stock-cover').set(kitchenA());
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body.every((u) => u.branch_id === s.branchA)).toBe(true);
  });

  it('keeps both routes away from cashiers', async () => {
    for (const url of ['/api/kitchen/shopping-list', '/api/kitchen/stock-cover']) {
      expect((await api().get(url).set(auth(s.tokens.cashierA))).status).toBe(403);
    }
  });
});

describe('kitchen accounts in Staff', () => {
  const create = (body) => api().post('/api/staff').set(auth(s.tokens.owner)).send(body);
  const account = { full_name: 'New Cook', user_name: 'new_cook', password: 'secret123', role: 'kitchen' };

  it('lets the owner create one for a branch', async () => {
    const res = await create({ ...account, branch_id: s.branchA });
    expect(res.status).toBe(201);
    expect(res.body.staff).toMatchObject({ role: 'kitchen', branch_id: s.branchA });
  });

  it('requires a branch', async () => {
    const res = await create(account);
    expect(res.status).toBe(400);
    expect(msg(res)).toMatch(/branch/i);
  });

  it('refuses a deactivated branch', async () => {
    await pool.query('UPDATE branches SET is_active = false WHERE branch_id = $1', [s.branchB]);
    const res = await create({ ...account, branch_id: s.branchB });
    expect(res.status).toBe(400);
    expect(msg(res)).toMatch(/deactivated/i);
  });

  it('can turn a cashier into kitchen staff, keeping the branch', async () => {
    const res = await api().put(`/api/staff/${s.users.cashierA}`).set(auth(s.tokens.owner)).send({ role: 'kitchen' });
    expect(res.status).toBe(200);
    expect(res.body.staff).toMatchObject({ role: 'kitchen', branch_id: s.branchA });
  });

  it('cannot leave a kitchen account without a branch', async () => {
    const res = await api().put(`/api/staff/${s.users.kitchenA}`).set(auth(s.tokens.owner)).send({ branch_id: null });
    expect(res.status).toBe(400);
  });

  it('lists the kitchen role and the reset flag', async () => {
    const res = await api().get('/api/staff').set(auth(s.tokens.owner));
    const row = res.body.find((u) => u.user_id === s.users.kitchenA);
    expect(row).toMatchObject({ role: 'kitchen', must_change_password: false });
  });

  it('keeps Staff owner-only', async () => {
    expect((await api().get('/api/staff').set(kitchenA())).status).toBe(403);
  });
});

describe('kitchen shift hours', () => {
  it('refuses sign-in when the branch is closed and signs out someone already in', async () => {
    expect((await api().get('/api/auth/me').set(kitchenA())).status).toBe(200);
    await setHours(s.branchA, manilaTime(180), manilaTime(300));

    const me = await api().get('/api/auth/me').set(kitchenA());
    expect(me.status).toBe(401);
    expect(me.body.code).toBe('OUTSIDE_HOURS');

    const res = await login('kitchen_a', PASSWORD, 'kitchen');
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('OUTSIDE_HOURS');
  });

  it('allows sign-in inside the hours', async () => {
    await setHours(s.branchA, manilaTime(-60), manilaTime(120));
    expect((await login('kitchen_a', PASSWORD, 'kitchen')).status).toBe(200);
  });

  it('never limits the owner', async () => {
    await setHours(s.branchA, manilaTime(180), manilaTime(300));
    expect((await login('owner', PASSWORD, 'owner')).status).toBe(200);
    expect((await api().get('/api/inventory').set(auth(s.tokens.owner))).status).toBe(200);
  });
});