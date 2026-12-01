import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import jwt from 'jsonwebtoken';
import { api, auth, pool, rows, msg, resetDatabase, seed, PASSWORD, clearUserCache } from '../helpers/db.mjs';
import { requireSrc } from '../helpers/native.mjs';

const { resetAccountLimit } = requireSrc('routes/authRoutes');
const SECRET = 'test-secret-not-for-production';
const INVALID = { message: 'Invalid Credentials' };

let s;
beforeEach(async () => {
  await resetDatabase();
  s = await seed();
  for (const n of ['owner', 'cashier_a', 'cashier_b']) resetAccountLimit(n);
});
afterAll(() => pool.end());

const login = (user_name, password, portal = 'cashier') =>
  api().post('/api/auth/login').send({ user_name, password, portal });

// "HH:MM" in Manila time, `hours` from now. Wide margins keep these tests safe at any time of day,
// and the times wrap past midnight the same way the code does.
const manila = (hours = 0) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Manila', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .format(new Date(Date.now() + hours * 3600e3));
const setHours = (opens, closes) =>
  pool.query('UPDATE branches SET opens_at = $1, closes_at = $2 WHERE branch_id = $3', [opens, closes, s.branchA]);

describe('branch shift hours at sign-in (R-O1)', () => {
  it('lets a cashier in while the branch is open', async () => {
    await setHours(manila(-2), manila(4));
    expect((await login('cashier_a', PASSWORD)).status).toBe(200);
  });

  it('allows 30 minutes before opening and 1 hour after closing', async () => {
    await setHours(manila(0.25), manila(6)); // opens in 15 minutes
    expect((await login('cashier_a', PASSWORD)).status).toBe(200);
    await setHours(manila(-6), manila(-0.5)); // closed 30 minutes ago
    expect((await login('cashier_a', PASSWORD)).status).toBe(200);
  });

  it('refuses well before opening and well after closing, with a code the app can act on', async () => {
    await setHours(manila(3), manila(8));
    const early = await login('cashier_a', PASSWORD);
    expect(early.status).toBe(403);
    expect(early.body.code).toBe('OUTSIDE_HOURS');
    expect(early.body.message).toMatch(/closed right now/);
    expect(early.body.message).toMatch(/AM|PM/); // shows the opening hours

    await setHours(manila(-9), manila(-3));
    const late = await login('cashier_a', PASSWORD);
    expect(late.status).toBe(403);
    expect(late.body.code).toBe('OUTSIDE_HOURS');
  });

  it('only tells a cashier the branch is closed after a correct password', async () => {
    await setHours(manila(3), manila(8));
    const wrong = await login('cashier_a', 'wrong-password');
    expect(wrong.status).toBe(401);
    expect(wrong.body).toEqual(INVALID);
  });

  it('never limits the owner, and empty hours mean no limit', async () => {
    await setHours(manila(3), manila(8));
    expect((await login('owner', PASSWORD, 'owner')).status).toBe(200);
    await setHours(null, null);
    expect((await login('cashier_a', PASSWORD)).status).toBe(200);
  });

  it('signs out a cashier who is already in once the branch closes', async () => {
    const { body } = await login('cashier_a', PASSWORD);
    expect((await api().get('/api/auth/me').set(auth(body.token))).status).toBe(200);

    await setHours(manila(3), manila(8));
    clearUserCache(); // inside the 15-second memory the old answer could still be used
    const res = await api().get('/api/auth/me').set(auth(body.token));
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('OUTSIDE_HOURS');
  });
});

describe('temporary password at sign-in (R-O2)', () => {
  const makeTemp = (expiry) =>
    pool.query(`UPDATE users SET must_change_password = true, temp_password_expires_at = ${expiry} WHERE user_name = 'cashier_a'`);

  it('works inside its 24 hours and flags the forced change', async () => {
    await makeTemp(`now() + interval '2 hours'`);
    const res = await login('cashier_a', PASSWORD);
    expect(res.status).toBe(200);
    expect(res.body.user.must_change_password).toBe(true);
  });

  it('is refused with the generic message once expired', async () => {
    await makeTemp(`now() - interval '1 minute'`);
    const res = await login('cashier_a', PASSWORD);
    expect(res.status).toBe(401);
    expect(res.body).toEqual(INVALID);
  });

  it('ignores an old expiry date when the password is no longer temporary', async () => {
    await pool.query(`UPDATE users SET must_change_password = false, temp_password_expires_at = now() - interval '5 days' WHERE user_name = 'cashier_a'`);
    expect((await login('cashier_a', PASSWORD)).status).toBe(200);
  });
});

describe('forced password change', () => {
  async function tempSession() {
    await pool.query(`UPDATE users SET must_change_password = true, temp_password_expires_at = now() + interval '2 hours' WHERE user_name = 'cashier_a'`);
    return (await login('cashier_a', PASSWORD)).body.token;
  }

  it('answers PASSWORD_CHANGE_REQUIRED everywhere except me, change-password and logout', async () => {
    const token = await tempSession();
    for (const res of [
      await api().get('/api/orders').set(auth(token)),
      await api().get('/api/orders?date=2026-01-01').set(auth(token)),
      await api().post('/api/orders').set(auth(token)).send({}),
      await api().get(`/api/branches/${s.branchA}/inventory`).set(auth(token)),
    ]) {
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('PASSWORD_CHANGE_REQUIRED');
    }
    expect((await api().get('/api/auth/me').set(auth(token))).status).toBe(200);
    expect((await api().get('/api/auth/me?x=1').set(auth(token))).status).toBe(200);
    expect((await api().post('/api/auth/logout').set(auth(token))).status).toBe(200);
  });

  it('completes: new token, flag cleared, old password dead, new password works, orders open up', async () => {
    const token = await tempSession();
    const res = await api().post('/api/auth/change-password').set(auth(token))
      .send({ current_password: PASSWORD, new_password: 'brand-new-1' });
    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ user_name: 'cashier_a', must_change_password: false });

    const [u] = await rows(`SELECT must_change_password, temp_password_expires_at, password_changed_at FROM users WHERE user_name = 'cashier_a'`);
    expect(u.must_change_password).toBe(false);
    expect(u.temp_password_expires_at).toBeNull();
    expect(u.password_changed_at).not.toBeNull();

    expect((await api().get('/api/orders').set(auth(res.body.token))).status).toBe(200);
    expect((await login('cashier_a', PASSWORD)).status).toBe(401);
    expect((await login('cashier_a', 'brand-new-1')).status).toBe(200);
  });
});

describe('choosing a new password', () => {
  const change = (token, body) => api().post('/api/auth/change-password').set(auth(token)).send(body);

  it('needs a sign-in', async () => {
    expect((await api().post('/api/auth/change-password').send({ current_password: PASSWORD, new_password: 'brand-new-1' })).status).toBe(401);
  });

  it('refuses a wrong current password and reusing the current one', async () => {
    const wrong = await change(s.tokens.cashierA, { current_password: 'nope-nope', new_password: 'brand-new-1' });
    expect(wrong.status).toBe(400);
    expect(msg(wrong)).toMatch(/current password is incorrect/);

    const same = await change(s.tokens.cashierA, { current_password: PASSWORD, new_password: PASSWORD });
    expect(same.status).toBe(400);
    expect(msg(same)).toMatch(/different/);
    expect((await login('cashier_a', PASSWORD)).status).toBe(200); // nothing changed
  });

  // Section 3 says 6 to 72 characters. I have not seen authValidators.js. If this fails, send me that file.
  it('refuses a new password shorter than 6 or longer than 72 characters', async () => {
    expect((await change(s.tokens.cashierA, { current_password: PASSWORD, new_password: 'abc12' })).status).toBe(400);
    expect((await change(s.tokens.cashierA, { current_password: PASSWORD, new_password: 'x'.repeat(73) })).status).toBe(400);
  });
});

describe('sessions end when the password changes', () => {
  it('refuses a token issued before the last password change, but not one issued after', async () => {
    const payload = { user_id: s.users.cashierA, role: 'cashier', branch_id: s.branchA };
    const before = jwt.sign({ ...payload, iat: Math.floor(Date.now() / 1000) - 120 }, SECRET, { expiresIn: '8h' });
    await pool.query(`UPDATE users SET password_changed_at = now() - interval '1 minute' WHERE user_id = $1`, [s.users.cashierA]);
    clearUserCache();

    const dead = await api().get('/api/auth/me').set(auth(before));
    expect(dead.status).toBe(401);
    expect(dead.body.code).toBe('SESSION_EXPIRED');
    expect(dead.body.message).toMatch(/password was changed/);

    expect((await api().get('/api/auth/me').set(auth(s.tokens.cashierA))).status).toBe(200);
  });
});