import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { api, pool, resetDatabase, seed, PASSWORD } from '../helpers/db.mjs';
import { requireSrc } from '../helpers/native.mjs';

const { resetAccountLimit } = requireSrc('routes/authRoutes'); // what the Unlock button calls

beforeAll(async () => {
  await resetDatabase();
  await seed();
});
// The counters live in server memory and survive between tests, so clear the ones we use.
beforeEach(() => {
  for (const name of ['owner', 'cashier_a', 'cashier_b']) resetAccountLimit(name);
});
afterAll(() => pool.end());

const login = (user_name, password, portal = 'cashier') =>
  api().post('/api/auth/login').send({ user_name, password, portal });

async function failTimes(n, user = 'cashier_a', portal = 'cashier') {
  for (let i = 0; i < n; i += 1) expect((await login(user, 'wrong-password', portal)).status).toBe(401);
}

describe('sign-in limits (section 3, R-O3)', () => {
  it('does not count successful sign-ins, so a whole shift on one network is never locked out', async () => {
    for (let i = 0; i < 8; i += 1) expect((await login('cashier_a', PASSWORD)).status).toBe(200);
  });

  it('locks one cashier account after 5 failed tries, even for the correct password', async () => {
    await failTimes(5);
    const blocked = await login('cashier_a', 'wrong-password');
    expect(blocked.status).toBe(429);
    expect(blocked.body.code).toBe('RATE_LIMITED');
    expect(blocked.body.message).toMatch(/this account/);
    expect(blocked.body.message).toMatch(/unlock/i);
    expect((await login('cashier_a', PASSWORD)).status).toBe(429);
  });

  it("counts per username: one cashier's typos do not lock the others out", async () => {
    await failTimes(5, 'cashier_a');
    expect((await login('cashier_a', 'wrong-password')).status).toBe(429);
    expect((await login('cashier_b', PASSWORD)).status).toBe(200);
    expect((await login('owner', PASSWORD, 'owner')).status).toBe(200);
  });

  it('treats the username as case-insensitive and trimmed', async () => {
    for (const name of ['CASHIER_A', 'CASHIER_A', 'CASHIER_A', ' cashier_a ', ' cashier_a ']) {
      expect((await login(name, 'wrong-password')).status).toBe(401);
    }
    expect((await login('cashier_a', PASSWORD)).status).toBe(429);
  });

  it('Unlock clears the lockout without changing the password', async () => {
    await failTimes(5);
    expect((await login('cashier_a', PASSWORD)).status).toBe(429);
    resetAccountLimit('cashier_a');
    expect((await login('cashier_a', PASSWORD)).status).toBe(200);
  });

  it('the owner portal allows 15 failed tries, then a 5-minute wait', async () => {
    await failTimes(15, 'owner', 'owner');
    const blocked = await login('owner', 'wrong-password', 'owner');
    expect(blocked.status).toBe(429);
    expect(blocked.body.message).toMatch(/5 minutes/);
    expect((await login('owner', PASSWORD, 'owner')).status).toBe(429);
  });

  it('counts the cashier page and the owner page separately', async () => {
    await failTimes(5, 'owner', 'cashier'); // an owner mistyping on the cashier page
    expect((await login('owner', 'wrong-password', 'cashier')).status).toBe(429);
    expect((await login('owner', PASSWORD, 'owner')).status).toBe(200);
  });
});