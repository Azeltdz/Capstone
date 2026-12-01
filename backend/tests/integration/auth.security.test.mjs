import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import jwt from 'jsonwebtoken';
import {
  api, auth, pool, resetDatabase, seed, PASSWORD, count, msg, manilaTime, setHours,
} from '../helpers/db.mjs';
import { requireSrc } from '../helpers/native.mjs';

const { resetAccountLimit } = requireSrc('routes/authRoutes');
const SECRET = 'test-secret-not-for-production';
const NAMES = ['owner', 'cashier_a', 'cashier_b', 'kitchen_a', 'kitchen_b'];
// 10 characters, with no I, O, l or o
const TEMP_FORMAT = /^[A-HJ-NP-Za-km-np-z2-9]{10}$/;

let s;
beforeEach(async () => {
  await resetDatabase();
  s = await seed();
  NAMES.forEach((n) => resetAccountLimit(n));
});
afterAll(() => pool.end());

const login = (user_name, password, portal) => api().post('/api/auth/login').send({ user_name, password, portal });
const owner = () => auth(s.tokens.owner);
const oldToken = (userId, role, branchId) =>
  jwt.sign({ user_id: userId, role, branch_id: branchId, iat: Math.floor(Date.now() / 1000) - 120 }, SECRET, { expiresIn: '8h' });

const ROLES = [
  { role: 'cashier', name: 'cashier_a', token: () => s.tokens.cashierA, user: () => s.users.cashierA, route: '/api/orders' },
  { role: 'kitchen', name: 'kitchen_a', token: () => s.tokens.kitchenA, user: () => s.users.kitchenA, route: '/api/branches' },
];

describe.each(ROLES)('shift hours for a $role', ({ role, name, token }) => {
  it('has no limit when no hours are set', async () => {
    expect((await login(name, PASSWORD, role)).status).toBe(200);
  });

  it('allows sign-in inside the hours', async () => {
    await setHours(s.branchA, manilaTime(-60), manilaTime(120));
    expect((await login(name, PASSWORD, role)).status).toBe(200);
  });

  it('allows sign-in 20 minutes before opening', async () => {
    await setHours(s.branchA, manilaTime(20), manilaTime(240));
    expect((await login(name, PASSWORD, role)).status).toBe(200);
  });

  it('allows sign-in up to an hour after closing', async () => {
    await setHours(s.branchA, manilaTime(-300), manilaTime(-40));
    expect((await login(name, PASSWORD, role)).status).toBe(200);
  });

  it('refuses sign-in outside the hours', async () => {
    await setHours(s.branchA, manilaTime(180), manilaTime(300));
    const res = await login(name, PASSWORD, role);
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('OUTSIDE_HOURS');
    expect(res.body.message).toMatch(/closed/i);
  });

  it('refuses sign-in more than an hour after closing', async () => {
    await setHours(s.branchA, manilaTime(-300), manilaTime(-90));
    expect((await login(name, PASSWORD, role)).status).toBe(403);
  });

  it('signs out an account that is already in when the window ends', async () => {
    expect((await api().get('/api/auth/me').set(auth(token()))).status).toBe(200);
    await setHours(s.branchA, manilaTime(180), manilaTime(300));
    const res = await api().get('/api/auth/me').set(auth(token()));
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('OUTSIDE_HOURS');
  });
});

describe('shift hours never limit the owner', () => {
  it('lets the owner sign in and work while every branch is closed', async () => {
    await setHours(s.branchA, manilaTime(180), manilaTime(300));
    await setHours(s.branchB, manilaTime(180), manilaTime(300));
    expect((await login('owner', PASSWORD, 'owner')).status).toBe(200);
    expect((await api().get('/api/inventory').set(owner())).status).toBe(200);
  });
});

describe.each(ROLES)('temporary password for a $role', ({ role, name, user, route }) => {
  const reset = () => api().post(`/api/staff/${user()}/reset-password`).set(owner());

  it('resets, forces a change, and ends the older sessions', async () => {
    const stale = oldToken(user(), role, s.branchA);
    expect((await api().get('/api/auth/me').set(auth(stale))).status).toBe(200);

    const res = await reset();
    expect(res.status).toBe(200);
    const temp = res.body.temporary_password;
    expect(temp).toMatch(TEMP_FORMAT);
    expect(await count('password_resets', 'user_id = $1', [user()])).toBe(1);

    const gone = await api().get('/api/auth/me').set(auth(stale));
    expect(gone.status).toBe(401);
    expect(gone.body.code).toBe('SESSION_EXPIRED');

    expect((await login(name, PASSWORD, role)).status).toBe(401); // the old password is dead
    const first = await login(name, temp, role);
    expect(first.status).toBe(200);
    expect(first.body.user.must_change_password).toBe(true);
    const tempToken = first.body.token;

    const blocked = await api().get(route).set(auth(tempToken));
    expect(blocked.status).toBe(403);
    expect(blocked.body.code).toBe('PASSWORD_CHANGE_REQUIRED');
    expect((await api().get('/api/auth/me').set(auth(tempToken))).status).toBe(200);

    const changed = await api().post('/api/auth/change-password').set(auth(tempToken))
      .send({ current_password: temp, new_password: 'brand-new-pass' });
    expect(changed.status).toBe(200);
    expect(changed.body.user.must_change_password).toBe(false);
    expect((await api().get(route).set(auth(changed.body.token))).status).toBe(200);

    expect((await login(name, temp, role)).status).toBe(401);
    expect((await login(name, 'brand-new-pass', role)).status).toBe(200);
  });

  it('stops working after 24 hours if it was never used', async () => {
    const temp = (await reset()).body.temporary_password;
    await pool.query(`UPDATE users SET temp_password_expires_at = NOW() - INTERVAL '1 hour' WHERE user_id = $1`, [user()]);
    expect((await login(name, temp, role)).status).toBe(401);
  });

  it('shows in the staff list as a reset pending', async () => {
    await reset();
    const list = await api().get('/api/staff').set(owner());
    expect(list.body.find((u) => u.user_id === user()).must_change_password).toBe(true);
  });
});

describe('who may reset a password', () => {
  it('is owner only', async () => {
    const res = await api().post(`/api/staff/${s.users.cashierB}/reset-password`).set(auth(s.tokens.cashierA));
    expect(res.status).toBe(403);
    expect((await api().post(`/api/staff/${s.users.cashierB}/reset-password`).set(auth(s.tokens.kitchenA))).status).toBe(403);
  });

  it('cannot be used on your own account', async () => {
    const res = await api().post(`/api/staff/${s.users.owner}/reset-password`).set(owner());
    expect(res.status).toBe(400);
  });

  it('answers 404 for someone who does not exist', async () => {
    expect((await api().post('/api/staff/99999/reset-password').set(owner())).status).toBe(404);
  });
});

describe('changing your own password', () => {
  const change = (body) => api().post('/api/auth/change-password').set(auth(s.tokens.cashierA)).send(body);

  it('needs the right current password', async () => {
    const res = await change({ current_password: 'not-my-password', new_password: 'another-pass' });
    expect(res.status).toBe(400);
    expect(msg(res)).toMatch(/incorrect/i);
  });

  it('must be different from the current one', async () => {
    const res = await change({ current_password: PASSWORD, new_password: PASSWORD });
    expect(res.status).toBe(400);
    expect(msg(res)).toMatch(/different/i);
  });

  it('must be at least 6 characters', async () => {
    expect((await change({ current_password: PASSWORD, new_password: 'abc' })).status).toBe(400);
  });

  it('works, and the new password signs in', async () => {
    const res = await change({ current_password: PASSWORD, new_password: 'another-pass' });
    expect(res.status).toBe(200);
    expect(typeof res.body.token).toBe('string');
    expect((await login('cashier_a', PASSWORD, 'cashier')).status).toBe(401);
    expect((await login('cashier_a', 'another-pass', 'cashier')).status).toBe(200);
  });

  it('needs a sign-in', async () => {
    expect((await api().post('/api/auth/change-password').send({ current_password: PASSWORD, new_password: 'another-pass' })).status).toBe(401);
  });
});

describe('sign-in limits', () => {
  const fail = (name, portal) => login(name, 'wrong-password', portal);

  it('locks one account after 5 failures without touching other accounts', async () => {
    for (let i = 0; i < 5; i++) expect((await fail('cashier_a', 'cashier')).status).toBe(401);
    const blocked = await login('cashier_a', PASSWORD, 'cashier');
    expect(blocked.status).toBe(429);
    expect(blocked.body.code).toBe('RATE_LIMITED');
    expect((await login('cashier_b', PASSWORD, 'cashier')).status).toBe(200);
  });

  it('applies the same limit to kitchen accounts', async () => {
    for (let i = 0; i < 5; i++) await fail('kitchen_a', 'kitchen');
    expect((await login('kitchen_a', PASSWORD, 'kitchen')).status).toBe(429);
    expect((await login('kitchen_b', PASSWORD, 'kitchen')).status).toBe(200);
  });

  it('is softer for the owner page', async () => {
    for (let i = 0; i < 8; i++) expect((await fail('owner', 'owner')).status).toBe(401);
    expect((await login('owner', PASSWORD, 'owner')).status).toBe(200);
  });

  it('lets the owner unlock a locked account without changing its password', async () => {
    for (let i = 0; i < 5; i++) await fail('cashier_a', 'cashier');
    expect((await login('cashier_a', PASSWORD, 'cashier')).status).toBe(429);

    const res = await api().post(`/api/staff/${s.users.cashierA}/unlock`).set(owner());
    expect(res.status).toBe(200);
    expect((await login('cashier_a', PASSWORD, 'cashier')).status).toBe(200);
  });

  it('keeps Unlock owner-only, and answers 404 for an unknown account', async () => {
    expect((await api().post(`/api/staff/${s.users.cashierB}/unlock`).set(auth(s.tokens.cashierA))).status).toBe(403);
    expect((await api().post('/api/staff/99999/unlock').set(owner())).status).toBe(404);
  });
});

describe('activating and deactivating accounts', () => {
  it('deactivates an account and then activates it again', async () => {
    const off = await api().patch(`/api/staff/${s.users.cashierB}/deactivate`).set(owner());
    expect(off.status).toBe(200);
    expect(off.body.staff.is_active).toBe(false);

    const gone = await api().get('/api/auth/me').set(auth(s.tokens.cashierB));
    expect(gone.status).toBe(401);
    expect(gone.body.code).toBe('ACCOUNT_INACTIVE');

    const on = await api().patch(`/api/staff/${s.users.cashierB}/activate`).set(owner());
    expect(on.status).toBe(200); // this used to answer 500
    expect(on.body.staff.is_active).toBe(true);
    expect((await api().get('/api/auth/me').set(auth(s.tokens.cashierB))).status).toBe(200);
  });

  it('refuses to deactivate your own account', async () => {
    expect((await api().patch(`/api/staff/${s.users.owner}/deactivate`).set(owner())).status).toBe(400);
  });

  it('answers 404 for an account that does not exist', async () => {
    expect((await api().patch('/api/staff/99999/activate').set(owner())).status).toBe(404);
  });
});