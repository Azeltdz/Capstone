import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcrypt';
import { api, auth, pool, rows, count, msg, resetDatabase, seed, PASSWORD } from '../helpers/db.mjs';
import { requireSrc } from '../helpers/native.mjs';

const { resetAccountLimit } = requireSrc('routes/authRoutes');
const SECRET = 'test-secret-not-for-production';

// seed() creates 5 accounts: owner, cashier_a, cashier_b, kitchen_a, kitchen_b.
// Change this one number if the seed ever gains or loses an account.
const SEEDED_USERS = 5;

let s;
beforeEach(async () => {
  await resetDatabase();
  s = await seed();
  // sign-in counters live in server memory, so clear the ones these tests use
  for (const n of ['owner', 'cashier_a', 'cashier_b', 'new_cashier']) resetAccountLimit(n);
});
afterAll(() => pool.end());

const OWNER = () => s.tokens.owner;
const A = () => s.tokens.cashierA;
const get = (t, url) => api().get(url).set(auth(t));
const post = (t, url, body = {}) => api().post(url).set(auth(t)).send(body);
const put = (t, url, body = {}) => api().put(url).set(auth(t)).send(body);
const patch = (t, url, body = {}) => api().patch(url).set(auth(t)).send(body);
const login = (user_name, password, portal = 'cashier') =>
  api().post('/api/auth/login').send({ user_name, password, portal });
const newCashier = (o = {}) => ({
  full_name: 'New Cashier', user_name: 'new_cashier', password: 'secret99', role: 'cashier', branch_id: s.branchA, ...o,
});
const oldToken = (user_id, role, branch_id) =>
  jwt.sign({ user_id, role, branch_id, iat: Math.floor(Date.now() / 1000) - 60 }, SECRET, { expiresIn: '8h' });

describe('Staff is owner-only (section 2.4)', () => {
  it('refuses a cashier on every staff route, and a visitor with no sign-in', async () => {
    const id = s.users.cashierB;
    const calls = [
      () => get(A(), '/api/staff'),
      () => get(A(), `/api/staff/${id}`),
      () => post(A(), '/api/staff', newCashier()),
      () => put(A(), `/api/staff/${id}`, { full_name: 'X' }),
      () => patch(A(), `/api/staff/${id}/deactivate`),
      () => patch(A(), `/api/staff/${id}/activate`),
      () => post(A(), `/api/staff/${id}/reset-password`),
      () => post(A(), `/api/staff/${id}/unlock`),
    ];
    for (const call of calls) expect((await call()).status).toBe(403);
    expect((await api().get('/api/staff')).status).toBe(401);
    expect(await count('users')).toBe(SEEDED_USERS);
  });
});

describe('listing staff', () => {
  it('lists every account in id order, with no password', async () => {
    const res = await get(OWNER(), '/api/staff');
    expect(res.status).toBe(200);
    expect(res.body.map((u) => u.user_name)).toEqual(['owner', 'cashier_a', 'cashier_b', 'kitchen_a', 'kitchen_b']);
    expect(Object.keys(res.body[1]).sort()).toEqual(
      ['branch_id', 'created_at', 'full_name', 'is_active', 'must_change_password', 'role', 'user_id', 'user_name']
    );
    expect(JSON.stringify(res.body)).not.toMatch(/\$2[aby]\$/);
  });

  it('filters by branch', async () => {
    const res = await get(OWNER(), `/api/staff?branchId=${s.branchA}`);
    expect(res.body.map((u) => u.user_name)).toEqual(['cashier_a', 'kitchen_a']);
  });

  it('shows one account, or 404', async () => {
    const one = await get(OWNER(), `/api/staff/${s.users.cashierA}`);
    expect(one.status).toBe(200);
    expect(one.body).toMatchObject({ user_id: s.users.cashierA, user_name: 'cashier_a', role: 'cashier', branch_id: s.branchA });
    expect(one.body.password).toBeUndefined();
    expect((await get(OWNER(), '/api/staff/99999')).status).toBe(404);
  });
});

describe('creating an account', () => {
  it('creates a cashier with a hashed password, who can then sign in', async () => {
    const res = await post(OWNER(), '/api/staff', newCashier());
    expect(res.status).toBe(201);
    expect(res.body.staff).toMatchObject({ full_name: 'New Cashier', user_name: 'new_cashier', role: 'cashier', branch_id: s.branchA, is_active: true });
    expect(res.body.staff.password).toBeUndefined();

    const [{ password }] = await rows(`SELECT password FROM users WHERE user_name = 'new_cashier'`);
    expect(password).not.toBe('secret99');
    expect(await bcrypt.compare('secret99', password)).toBe(true);
    expect((await login('new_cashier', 'secret99')).status).toBe(200);
  });

  it('creates an owner with no branch, even if one is sent', async () => {
    const res = await post(OWNER(), '/api/staff', newCashier({ user_name: 'owner2', role: 'owner' }));
    expect(res.status).toBe(201);
    expect(res.body.staff.branch_id).toBeNull();
  });

  it('refuses a cashier with no branch, an unknown branch, or a closed branch', async () => {
    const none = await post(OWNER(), '/api/staff', newCashier({ branch_id: undefined }));
    expect(none.status).toBe(400);
    expect(msg(none)).toMatch(/assigned a branch/);

    const unknown = await post(OWNER(), '/api/staff', newCashier({ branch_id: 99999 }));
    expect(unknown.status).toBe(400);
    expect(msg(unknown)).toMatch(/Branch not found/);

    await pool.query('UPDATE branches SET is_active = false WHERE branch_id = $1', [s.branchB]);
    const closed = await post(OWNER(), '/api/staff', newCashier({ branch_id: s.branchB }));
    expect(closed.status).toBe(400);
    expect(msg(closed)).toMatch(/deactivated/);
    expect(await count('users')).toBe(SEEDED_USERS);
  });

  it('refuses a username that is already taken', async () => {
    const res = await post(OWNER(), '/api/staff', newCashier({ user_name: 'cashier_a' }));
    expect(res.status).toBe(409);
    expect(msg(res)).toMatch(/already taken/);
  });

  it('refuses a missing name, a short username, a short password and an unknown role', async () => {
    for (const bad of [{ full_name: '' }, { user_name: 'ab' }, { password: '12345' }, { role: 'admin' }]) {
      expect((await post(OWNER(), '/api/staff', newCashier(bad))).status).toBe(400);
    }
    expect(await count('users')).toBe(SEEDED_USERS);
  });
});

describe('editing an account', () => {
  it('changes the name and moves a cashier to another active branch', async () => {
    const res = await put(OWNER(), `/api/staff/${s.users.cashierA}`, { full_name: 'Ana Renamed', branch_id: s.branchB });
    expect(res.status).toBe(200);
    expect(res.body.staff).toMatchObject({ full_name: 'Ana Renamed', branch_id: s.branchB, role: 'cashier' });
  });

  it('takes effect at once for a signed-in cashier (the 15-second memory is cleared)', async () => {
    expect((await get(A(), '/api/auth/me')).body.user.branch_id).toBe(s.branchA);
    await put(OWNER(), `/api/staff/${s.users.cashierA}`, { branch_id: s.branchB });
    expect((await get(A(), '/api/auth/me')).body.user.branch_id).toBe(s.branchB);
  });

  it('refuses an unknown or closed branch for a cashier', async () => {
    const unknown = await put(OWNER(), `/api/staff/${s.users.cashierA}`, { branch_id: 99999 });
    expect(unknown.status).toBe(400);
    expect(msg(unknown)).toMatch(/Branch not found/);

    await pool.query('UPDATE branches SET is_active = false WHERE branch_id = $1', [s.branchB]);
    const closed = await put(OWNER(), `/api/staff/${s.users.cashierA}`, { branch_id: s.branchB });
    expect(closed.status).toBe(400);
    expect(msg(closed)).toMatch(/deactivated/);
  });

  it('clears the branch when promoted to owner, and needs one again when made a cashier', async () => {
    const up = await put(OWNER(), `/api/staff/${s.users.cashierB}`, { role: 'owner' });
    expect(up.body.staff).toMatchObject({ role: 'owner', branch_id: null });

    const down = await put(OWNER(), `/api/staff/${s.users.cashierB}`, { role: 'cashier' });
    expect(down.status).toBe(400);
    expect(msg(down)).toMatch(/must be assigned to a branch/);

    const ok = await put(OWNER(), `/api/staff/${s.users.cashierB}`, { role: 'cashier', branch_id: s.branchB });
    expect(ok.body.staff).toMatchObject({ role: 'cashier', branch_id: s.branchB });
  });

  it('checks the request and the account', async () => {
    expect((await put(OWNER(), '/api/staff/99999', { full_name: 'X' })).status).toBe(404);
    expect((await put(OWNER(), `/api/staff/${s.users.cashierA}`, { full_name: '' })).status).toBe(400);
    expect((await put(OWNER(), `/api/staff/${s.users.cashierA}`, { role: 'admin' })).status).toBe(400);
  });
});

describe('activate and deactivate (R-O6: accounts are never erased)', () => {
  it('deactivates an account, signs the cashier out at once, and keeps the row', async () => {
    expect((await get(A(), '/api/auth/me')).status).toBe(200);
    const res = await patch(OWNER(), `/api/staff/${s.users.cashierA}/deactivate`);
    expect(res.status).toBe(200);
    expect(res.body.staff.is_active).toBe(false);

    const me = await get(A(), '/api/auth/me');
    expect(me.status).toBe(401);
    expect(me.body.code).toBe('ACCOUNT_INACTIVE');
    expect((await login('cashier_a', PASSWORD)).status).toBe(401);
    expect(await count('users')).toBe(SEEDED_USERS);
  });

  it('reactivates an account, which can then sign in again', async () => {
    await patch(OWNER(), `/api/staff/${s.users.cashierA}/deactivate`);
    const res = await patch(OWNER(), `/api/staff/${s.users.cashierA}/activate`);
    expect(res.status).toBe(200);
    expect(res.body.staff.is_active).toBe(true);
    expect((await login('cashier_a', PASSWORD)).status).toBe(200);
  });

  it('reactivating a cashier whose branch is closed still leaves them unable to sign in', async () => {
    await pool.query('UPDATE branches SET is_active = false WHERE branch_id = $1', [s.branchA]);
    await patch(OWNER(), `/api/staff/${s.users.cashierA}/deactivate`);
    expect((await patch(OWNER(), `/api/staff/${s.users.cashierA}/activate`)).status).toBe(200);
    const res = await login('cashier_a', PASSWORD);
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('BRANCH_INACTIVE');
  });

  it('refuses to deactivate your own account, and answers 404 for an unknown one', async () => {
    const own = await patch(OWNER(), `/api/staff/${s.users.owner}/deactivate`);
    expect(own.status).toBe(400);
    expect(msg(own)).toMatch(/own account/);
    expect((await rows('SELECT is_active FROM users WHERE user_id = $1', [s.users.owner]))[0].is_active).toBe(true);

    expect((await patch(OWNER(), '/api/staff/99999/deactivate')).status).toBe(404);
    expect((await patch(OWNER(), '/api/staff/99999/activate')).status).toBe(404);
  });
});

describe('temporary password reset (R-O2)', () => {
  const reset = (id) => post(OWNER(), `/api/staff/${id}/reset-password`);

  it('creates a 10-character password without look-alike characters, shown once', async () => {
    const res = await reset(s.users.cashierA);
    expect(res.status).toBe(200);
    expect(res.body.temporary_password).toMatch(/^[A-HJ-NP-Za-km-np-z2-9]{10}$/);
    expect(res.body.staff.password).toBeUndefined();
    expect(Date.parse(res.body.expires_at)).toBeGreaterThan(Date.now());

    const second = await reset(s.users.cashierA);
    expect(second.body.temporary_password).not.toBe(res.body.temporary_password);
  });

  it('stores only a hash, flags the forced change, and expires in 24 hours', async () => {
    const { body } = await reset(s.users.cashierA);
    const [u] = await rows(
      `SELECT password, must_change_password, password_changed_at,
              (temp_password_expires_at > now() + interval '23 hours'
               AND temp_password_expires_at < now() + interval '25 hours') AS about_24h
         FROM users WHERE user_id = $1`, [s.users.cashierA]);
    expect(u.password).not.toBe(body.temporary_password);
    expect(await bcrypt.compare(body.temporary_password, u.password)).toBe(true);
    expect(u.must_change_password).toBe(true);
    expect(u.password_changed_at).not.toBeNull();
    expect(u.about_24h).toBe(true);
  });

  it('writes one audit row: who was reset, and by whom', async () => {
    await reset(s.users.cashierA);
    const log = await rows('SELECT user_id, reset_by FROM password_resets');
    expect(log).toEqual([{ user_id: s.users.cashierA, reset_by: s.users.owner }]);
    await reset(s.users.cashierA);
    expect(await count('password_resets')).toBe(2);
  });

  it('kills the old password, accepts the temporary one, and ends older sessions', async () => {
    const old = oldToken(s.users.cashierA, 'cashier', s.branchA);
    expect((await get(old, '/api/auth/me')).status).toBe(200);

    const { body } = await reset(s.users.cashierA);

    const dead = await get(old, '/api/auth/me');
    expect(dead.status).toBe(401);
    expect(dead.body.code).toBe('SESSION_EXPIRED');

    expect((await login('cashier_a', PASSWORD)).status).toBe(401);
    const fresh = await login('cashier_a', body.temporary_password);
    expect(fresh.status).toBe(200);
    expect(fresh.body.user.must_change_password).toBe(true);
  });

  it('refuses your own account and an unknown account, and writes nothing', async () => {
    const own = await reset(s.users.owner);
    expect(own.status).toBe(400);
    expect(msg(own)).toMatch(/Change password/);
    expect((await reset(99999)).status).toBe(404);
    expect(await count('password_resets')).toBe(0);
  });
});

describe('Unlock (section 3)', () => {
  it('clears a lockout without changing the password', async () => {
    for (let i = 0; i < 5; i += 1) expect((await login('cashier_a', 'wrong-password')).status).toBe(401);
    expect((await login('cashier_a', PASSWORD)).status).toBe(429);

    const res = await post(OWNER(), `/api/staff/${s.users.cashierA}/unlock`);
    expect(res.status).toBe(200);
    expect(res.body.message).toMatch(/Ana Cashier can sign in again/);
    expect(res.body.staff).toEqual({ user_id: s.users.cashierA, full_name: 'Ana Cashier' });

    expect((await login('cashier_a', PASSWORD)).status).toBe(200);
  });

  it('answers 404 for an unknown account', async () => {
    expect((await post(OWNER(), '/api/staff/99999/unlock')).status).toBe(404);
  });
});

describe('kitchen accounts', () => {
  const newKitchen = (o = {}) => newCashier({ full_name: 'Kai Kitchen', user_name: 'new_kitchen', role: 'kitchen', ...o });
  beforeEach(() => resetAccountLimit('new_kitchen'));

  it('creates a kitchen account in a branch, who signs in on the kitchen page only', async () => {
    const res = await post(OWNER(), '/api/staff', newKitchen());
    expect(res.status).toBe(201);
    expect(res.body.staff).toMatchObject({ user_name: 'new_kitchen', role: 'kitchen', branch_id: s.branchA, is_active: true });

    const ok = await login('new_kitchen', 'secret99', 'kitchen');
    expect(ok.status).toBe(200);
    expect(ok.body.user.role).toBe('kitchen');
    expect((await login('new_kitchen', 'secret99', 'cashier')).status).toBe(401);
  });

  it('needs an active branch, like a cashier', async () => {
    const none = await post(OWNER(), '/api/staff', newKitchen({ branch_id: undefined }));
    expect(none.status).toBe(400);
    expect(msg(none)).toMatch(/assigned a branch/);

    const unknown = await post(OWNER(), '/api/staff', newKitchen({ branch_id: 99999 }));
    expect(unknown.status).toBe(400);
    expect(msg(unknown)).toMatch(/Branch not found/);

    await pool.query('UPDATE branches SET is_active = false WHERE branch_id = $1', [s.branchB]);
    const closed = await post(OWNER(), '/api/staff', newKitchen({ branch_id: s.branchB }));
    expect(closed.status).toBe(400);
    expect(msg(closed)).toMatch(/deactivated/);
    expect(await count('users')).toBe(SEEDED_USERS);
  });

  it('appears in the staff list with its role', async () => {
    await post(OWNER(), '/api/staff', newKitchen());
    const res = await get(OWNER(), `/api/staff?branchId=${s.branchA}`);
    // Branch A already has cashier_a and the seeded kitchen_a; the new account has the highest id, so it comes last.
    expect(res.body.map((u) => [u.user_name, u.role])).toEqual([
      ['cashier_a', 'cashier'], ['kitchen_a', 'kitchen'], ['new_kitchen', 'kitchen'],
    ]);
  });

  it('can be renamed and moved to another branch, but never left without a branch', async () => {
    const { body } = await post(OWNER(), '/api/staff', newKitchen());
    const id = body.staff.user_id;

    const moved = await put(OWNER(), `/api/staff/${id}`, { full_name: 'Kai Renamed', branch_id: s.branchB });
    expect(moved.status).toBe(200);
    expect(moved.body.staff).toMatchObject({ full_name: 'Kai Renamed', role: 'kitchen', branch_id: s.branchB });

    const none = await put(OWNER(), `/api/staff/${id}`, { branch_id: null });
    expect(none.status).toBe(400);
    expect(msg(none)).toMatch(/must be assigned to a branch/);
  });

  it('can switch an existing cashier to kitchen from the edit form', async () => {
    const res = await put(OWNER(), `/api/staff/${s.users.cashierB}`, { role: 'kitchen' });
    expect(res.status).toBe(200);
    expect(res.body.staff.role).toBe('kitchen');
  });

  it('is signed out at once when deactivated, and can sign in again when reactivated', async () => {
    const { body } = await post(OWNER(), '/api/staff', newKitchen());
    const id = body.staff.user_id;
    const { body: session } = await login('new_kitchen', 'secret99', 'kitchen');
    expect((await get(session.token, '/api/auth/me')).status).toBe(200);

    expect((await patch(OWNER(), `/api/staff/${id}/deactivate`)).status).toBe(200);
    const me = await get(session.token, '/api/auth/me');
    expect(me.status).toBe(401);
    expect(me.body.code).toBe('ACCOUNT_INACTIVE');

    expect((await patch(OWNER(), `/api/staff/${id}/activate`)).status).toBe(200);
    expect((await login('new_kitchen', 'secret99', 'kitchen')).status).toBe(200);
  });

  it('gets a temporary password that works on the kitchen page and forces a change', async () => {
    const { body } = await post(OWNER(), '/api/staff', newKitchen());
    const reset = await post(OWNER(), `/api/staff/${body.staff.user_id}/reset-password`);
    expect(reset.status).toBe(200);
    const res = await login('new_kitchen', reset.body.temporary_password, 'kitchen');
    expect(res.status).toBe(200);
    expect(res.body.user.must_change_password).toBe(true);
  });
});