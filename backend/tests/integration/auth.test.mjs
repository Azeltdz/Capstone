import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import jwt from 'jsonwebtoken';
import { api, auth, pool, resetDatabase, seed, PASSWORD, tokenFor, clearUserCache } from '../helpers/db.mjs';
import { requireSrc } from '../helpers/native.mjs';

const { resetAccountLimit } = requireSrc('routes/authRoutes');
const { invalidateUserCache } = requireSrc('middleware/authMiddleware');
const { requireRole } = requireSrc('middleware/roleMiddleware');
const SECRET = 'test-secret-not-for-production';

for (const name of ['owner', 'cashier_a', 'cashier_b', 'gone', 'kitchen_a', 'kitchen_b']) resetAccountLimit(name);

let s;
beforeEach(async () => {
  await resetDatabase();
  s = await seed();
  for (const name of ['owner', 'cashier_a', 'cashier_b', 'gone']) resetAccountLimit(name);
});
afterAll(() => pool.end());

const login = (user_name, password, portal) => api().post('/api/auth/login').send({ user_name, password, portal });
const INVALID = { message: 'Invalid Credentials' };

describe('signing in', () => {
  it('signs a cashier in on the cashier page', async () => {
    const res = await login('cashier_a', PASSWORD, 'cashier');
    expect(res.status).toBe(200);
    expect(res.body.user).toEqual({
      user_id: s.users.cashierA, full_name: 'Ana Cashier', user_name: 'cashier_a', role: 'cashier',
      branch_id: s.branchA, must_change_password: false, permissions: [],
    });
    expect(typeof res.body.token).toBe('string');
    expect(res.body.user.password).toBeUndefined(); // the hash must never be sent
    expect(JSON.stringify(res.body)).not.toMatch(/\$2[aby]\$/); // no bcrypt hash anywhere in the response
  });

  it('signs the owner in on the owner page, with no branch', async () => {
    const res = await login('owner', PASSWORD, 'owner');
    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ role: 'owner', branch_id: null, permissions: ['*'] });
  });

  it('gives a token that lasts 8 hours and carries only id, role and branch', async () => {
    const { body } = await login('cashier_a', PASSWORD, 'cashier');
    const payload = jwt.decode(body.token);
    expect(Object.keys(payload).sort()).toEqual(['branch_id', 'exp', 'iat', 'role', 'user_id']);
    expect(payload.exp - payload.iat).toBe(8 * 60 * 60);
  });

  it('gives the identical answer for every kind of failure', async () => {
    await pool.query(`INSERT INTO users (branch_id, full_name, user_name, password, role, is_active)
                      SELECT branch_id, 'Gone', 'gone', password, 'cashier', false FROM users WHERE user_name = 'cashier_a'`);
    const failures = [
      await login('cashier_a', 'wrong-password', 'cashier'), // wrong password
      await login('nobody', PASSWORD, 'cashier'),            // unknown user
      await login('gone', PASSWORD, 'cashier'),              // deactivated account
      await login('cashier_a', PASSWORD, 'owner'),           // cashier on the owner page
      await login('owner', PASSWORD, 'cashier'),             // owner on the cashier page
      await login('kitchen_a', PASSWORD, 'cashier'),         // kitchen on the cashier page
      await login('cashier_a', PASSWORD, 'kitchen'),         // cashier on the kitchen page
    ];
    for (const res of failures) {
      expect(res.status).toBe(401);
      expect(res.body).toEqual(INVALID);
    }
  });

  it('rejects a malformed sign-in with a 400', async () => {
    expect((await api().post('/api/auth/login').send({ password: PASSWORD, portal: 'cashier' })).status).toBe(400);
    expect((await api().post('/api/auth/login').send({ user_name: '   ', password: PASSWORD, portal: 'cashier' })).status).toBe(400);
    expect((await api().post('/api/auth/login').send({ user_name: 'owner', portal: 'owner' })).status).toBe(400);
    expect((await api().post('/api/auth/login').send({ user_name: 'owner', password: PASSWORD, portal: 'admin' })).status).toBe(400);
    expect((await api().post('/api/auth/login').send({ user_name: 'owner', password: PASSWORD })).status).toBe(400);
  });

  it('tells a cashier their branch is closed, but only after a correct password', async () => {
    await pool.query('UPDATE branches SET is_active = false WHERE branch_id = $1', [s.branchA]);

    const right = await login('cashier_a', PASSWORD, 'cashier');
    expect(right.status).toBe(403);
    expect(right.body.code).toBe('BRANCH_INACTIVE');
    expect(right.body.message).toMatch(/deactivated/);

    const wrong = await login('cashier_a', 'wrong-password', 'cashier');
    expect(wrong.status).toBe(401);
    expect(wrong.body).toEqual(INVALID); // a closed branch must not leak to someone without the password
  });

  it('refuses a cashier who has no branch', async () => {
    await pool.query(`UPDATE users SET branch_id = NULL WHERE user_name = 'cashier_a'`);
    const res = await login('cashier_a', PASSWORD, 'cashier');
    expect(res.status).toBe(403);
    expect(res.body.message).toMatch(/No branch is assigned/);
  });

  it('lets the owner sign in even when a branch is closed', async () => {
    await pool.query('UPDATE branches SET is_active = false');
    expect((await login('owner', PASSWORD, 'owner')).status).toBe(200);
  });
});

describe('who am I', () => {
  it('includes the permission list the screen uses', async () => {
    const kitchen = await api().get('/api/auth/me').set(auth(s.tokens.kitchenA));
    expect(kitchen.status).toBe(200);
    expect(kitchen.body.user.permissions).toContain('inventory:restock');
    const owner = await api().get('/api/auth/me').set(auth(s.tokens.owner));
    expect(owner.body.user.permissions).toEqual(['*']);
  });

  it('returns the signed-in user without the password', async () => {
    const res = await api().get('/api/auth/me').set(auth(s.tokens.cashierA));
    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ user_id: s.users.cashierA, user_name: 'cashier_a', role: 'cashier', branch_id: s.branchA });
    expect(res.body.user.password).toBeUndefined();
  });

  it('answers 401 with a code the app can act on', async () => {
    const none = await api().get('/api/auth/me');
    expect(none.status).toBe(401);
    expect(none.body.code).toBe('SESSION_EXPIRED');

    const junk = await api().get('/api/auth/me').set({ Authorization: 'Bearer not-a-token' });
    expect(junk.status).toBe(401);
    expect(junk.body.code).toBe('SESSION_EXPIRED');

    const noBearer = await api().get('/api/auth/me').set({ Authorization: s.tokens.cashierA });
    expect(noBearer.status).toBe(401);
  });

  it('refuses an expired token and a token signed with another secret', async () => {
    const payload = { user_id: s.users.cashierA, role: 'cashier', branch_id: s.branchA };
    const expired = jwt.sign(payload, SECRET, { expiresIn: -10 });
    const forged = jwt.sign(payload, 'some-other-secret', { expiresIn: '8h' });
    expect((await api().get('/api/auth/me').set(auth(expired))).status).toBe(401);
    expect((await api().get('/api/auth/me').set(auth(forged))).status).toBe(401);
  });

  it('refuses a token for a user that does not exist', async () => {
    const ghost = tokenFor({ user_id: 99999, role: 'cashier', branch_id: s.branchA });
    const res = await api().get('/api/auth/me').set(auth(ghost));
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('ACCOUNT_INACTIVE');
  });
});

describe('the server rechecks the account on every request', () => {
  it('signs out a deactivated account (once the 15-second memory is cleared)', async () => {
    expect((await api().get('/api/auth/me').set(auth(s.tokens.cashierA))).status).toBe(200);

    await pool.query('UPDATE users SET is_active = false WHERE user_id = $1', [s.users.cashierA]);
    // inside the 15-second memory the old answer may still be used...
    invalidateUserCache(s.users.cashierA); // ...which is what a staff edit in the app does
    const res = await api().get('/api/auth/me').set(auth(s.tokens.cashierA));
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('ACCOUNT_INACTIVE');
  });

  it('signs out a cashier whose branch was closed', async () => {
    expect((await api().get('/api/auth/me').set(auth(s.tokens.cashierA))).status).toBe(200);
    await pool.query('UPDATE branches SET is_active = false WHERE branch_id = $1', [s.branchA]);
    clearUserCache();
    const res = await api().get('/api/auth/me').set(auth(s.tokens.cashierA));
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('BRANCH_INACTIVE');
  });

  it('takes role and branch from the database, not from the token', async () => {
    // an order that belongs to Branch B
    const placed = await api().post('/api/orders').set(auth(s.tokens.owner)).send({
      order_type: 'take-out', payment_method: 'cash', branch_id: s.branchB, items: [{ item_id: s.items.tea, quantity: 1 }],
    });
    expect(placed.status).toBe(201);
    const id = placed.body.order.transaction_id;

    // Ana is a Branch A cashier, but her token claims she is the owner
    const forged = tokenFor({ user_id: s.users.cashierA, role: 'owner', branch_id: null });
    const res = await api().get(`/api/orders/${id}`).set(auth(forged));
    expect(res.status).toBe(403);
  });

  it('logs out only for a signed-in user', async () => {
    expect((await api().post('/api/auth/logout').set(auth(s.tokens.cashierA))).status).toBe(200);
    expect((await api().post('/api/auth/logout')).status).toBe(401);
  });
});

describe('role guard', () => {
  const run = (role) => {
    const res = { code: null, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
    let passed = false;
    requireRole('owner')({ user: role ? { role } : undefined }, res, () => { passed = true; });
    return { res, passed };
  };

  it('lets the named role through and refuses everyone else', () => {
    expect(run('owner').passed).toBe(true);
    const cashier = run('cashier');
    expect(cashier.passed).toBe(false);
    expect(cashier.res.code).toBe(403);
    expect(run(undefined).res.code).toBe(403);
  });
});

describe('the app itself', () => {
  it('answers the health check and unknown routes', async () => {
    const health = await api().get('/api/health');
    expect(health.status).toBe(200);
    expect(health.body).toEqual({ status: 'ok' });

    const missing = await api().get('/api/nope');
    expect(missing.status).toBe(401);

    const signedIn = await api().get('/api/nope').set(auth(s.tokens.cashierA));
    expect(signedIn.status).toBe(403); // a router's owner-only guard answers before the 404 handler

    const ownerMissing = await api().get('/api/nope').set(auth(s.tokens.owner));
    expect(ownerMissing.status).toBe(404);
    expect(ownerMissing.body.message).toMatch(/Route not found/);
  });

  it('refuses every order route without a sign-in', async () => {
    expect((await api().get('/api/orders')).status).toBe(401);
    expect((await api().post('/api/orders').send({})).status).toBe(401);
    expect((await api().get('/api/orders/1')).status).toBe(401);
    expect((await api().patch('/api/orders/1/void').send({ reason: 'test' })).status).toBe(401);
  });
});
