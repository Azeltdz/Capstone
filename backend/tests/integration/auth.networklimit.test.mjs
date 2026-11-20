import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { api, pool, resetDatabase, seed, PASSWORD } from '../helpers/db.mjs';

beforeAll(async () => {
  await resetDatabase();
  await seed();
});
afterAll(() => pool.end());

const login = (user_name, password, portal = 'cashier') =>
  api().post('/api/auth/login').send({ user_name, password, portal });

describe('network sign-in limit', () => {
  it('blocks a whole network after 60 failed tries with different usernames', async () => {
    for (let i = 1; i <= 60; i += 1) expect((await login(`typo${i}`, 'wrong-password')).status).toBe(401);
    const blocked = await login('typo61', 'wrong-password');
    expect(blocked.status).toBe(429);
    expect(blocked.body.message).toMatch(/from this network/);
    expect((await login('cashier_a', PASSWORD)).status).toBe(429);
  }, 60000);
});