import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { api, auth, pool, resetDatabase, seed, clearUserCache, PASSWORD } from '../helpers/db.mjs';

let s;
beforeEach(async () => {
  await resetDatabase();
  s = await seed();
});
afterAll(() => pool.end());

const login = (user_name, password, portal) => api().post('/api/auth/login').send({ user_name, password, portal });
const INVALID = { message: 'Invalid credentials' };

describe('POST /api/auth/login', () => {
  it('signs a cashier in through the cashier page', async () => {
    const res = await login('cashier_a', PASSWORD, 'cashier');
    expect(res.status).toBe(200);
    expect(res.body.token).toEqual(expect.any(String));
    expect(res.body.user).toEqual({
      user_id: s.users.cashierA, full_name: 'Ana Cashier', user_name: 'cashier_a', role: 'cashier', branch_id: s.branchA,
    });
    expect(JSON.stringify(res.body)).not.toContain('password');
    expect(res.headers['set-cookie']).toBeUndefined(); // Bearer tokens only
  });

  it('signs an owner in through the owner page', async () => {
    const res = await login('owner', PASSWORD, 'owner');
    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ role: 'owner', branch_id: null });
  });

  it('gives a wrong page the same answer as a wrong password, so roles cannot be discovered', async () => {
    const wrongPassword = await login('cashier_a', 'nope-nope', 'cashier');
    const ownerOnCashierPage = await login('owner', PASSWORD, 'cashier');
    const cashierOnOwnerPage = await login('cashier_a', PASSWORD, 'owner');
    const unknownUser = await login('nobody', PASSWORD, 'cashier');

    for (const res of [wrongPassword, ownerOnCashierPage, cashierOnOwnerPage, unknownUser]) {
      expect(res.status).toBe(401);
      expect(res.body).toEqual(INVALID);
      expect(res.body.token).toBeUndefined();
    }
  });

  it('refuses a deactivated account with the same generic answer', async () => {
    await pool.query('UPDATE users SET is_active = false WHERE user_id = $1', [s.users.cashierA]);
    const res = await login('cashier_a', PASSWORD, 'cashier');
    expect(res.status).toBe(401);
    expect(res.body).toEqual(INVALID);
  });

  it('tells a cashier of a closed branch why, but only after a correct password', async () => {
    await pool.query('UPDATE branches SET is_active = false WHERE branch_id = $1', [s.branchA]);

    const right = await login('cashier_a', PASSWORD, 'cashier');
    expect(right.status).toBe(403);
    expect(right.body.code).toBe('BRANCH_INACTIVE');

    const wrong = await login('cashier_a', 'wrong-password', 'cashier');
    expect(wrong.status).toBe(401);
    expect(wrong.body).toEqual(INVALID); // nothing about the branch leaks to someone guessing
  });

  it('refuses a cashier who has no branch', async () => {
    await pool.query('UPDATE users SET branch_id = NULL WHERE user_id = $1', [s.users.cashierA]);
    const res = await login('cashier_a', PASSWORD, 'cashier');
    expect(res.status).toBe(403);
    expect(res.body.message).toMatch(/No branch is assigned/);
  });

  it('validates the request', async () => {
    expect((await login('cashier_a', PASSWORD, undefined)).status).toBe(400);
    expect((await login('cashier_a', PASSWORD, 'admin')).status).toBe(400);
    expect((await login('', PASSWORD, 'cashier')).status).toBe(400);
    expect((await login('cashier_a', '', 'cashier')).status).toBe(400);
    expect((await api().post('/api/auth/login').send({})).status).toBe(400);
  });
});

describe('every protected request re-checks the account', () => {
  const orders = (token) => api().get('/api/orders').set(auth(token));

  it('rejects requests with no token or a bad token', async () => {
    expect((await api().get('/api/orders')).status).toBe(401);
    expect((await orders('not.a.token')).status).toBe(401);
  });

  it('accepts a valid token', async () => {
    expect((await orders(s.tokens.cashierA)).status).toBe(200);
  });

  it('ignores a stale cookie when a valid Authorization header is sent', async () => {
    const res = await api().get('/api/orders').set(auth(s.tokens.cashierA)).set('Cookie', 'token=garbage');
    expect(res.status).toBe(200);
  });

  it('stops a deactivated account that still holds a token', async () => {
    await pool.query('UPDATE users SET is_active = false WHERE user_id = $1', [s.users.cashierA]);
    clearUserCache();
    const res = await orders(s.tokens.cashierA);
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('ACCOUNT_INACTIVE');
  });

  it('stops a cashier whose branch was deactivated, but not the owner', async () => {
    await pool.query('UPDATE branches SET is_active = false WHERE branch_id = $1', [s.branchA]);
    clearUserCache();
    const cashier = await orders(s.tokens.cashierA);
    expect(cashier.status).toBe(401);
    expect(cashier.body.code).toBe('BRANCH_INACTIVE');
    expect((await orders(s.tokens.owner)).status).toBe(200);
  });

  it('takes the role from the database, so a demoted owner loses owner powers at once', async () => {
    const ownerOnly = () => api().get(`/api/inventory/${s.inv.chickenA}/movements`).set(auth(s.tokens.owner));
    expect((await ownerOnly()).status).toBe(200);

    await pool.query(`UPDATE users SET role = 'cashier', branch_id = $2 WHERE user_id = $1`, [s.users.owner, s.branchA]);
    clearUserCache();
    expect((await ownerOnly()).status).toBe(403); // same old token, new role
  });

  it('takes the branch from the database, so a moved cashier works in the new branch', async () => {
    await pool.query('UPDATE users SET branch_id = $2 WHERE user_id = $1', [s.users.cashierA, s.branchB]);
    clearUserCache();
    const res = await api().post('/api/orders').set(auth(s.tokens.cashierA))
      .send({ order_type: 'take-out', payment_method: 'cash', items: [{ item_id: s.items.tea, quantity: 1 }] });
    expect(res.status).toBe(201);
    expect(res.body.order.branch_id).toBe(s.branchB);
  });
});
