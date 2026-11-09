import { describe, it, expect, beforeAll, afterAll } from 'vitest';

// The limit is read when the app loads, so set the real value first and only then load the app.
process.env.LOGIN_MAX_FAILED_ATTEMPTS = '10';
const { api, pool, resetDatabase, seed, PASSWORD } = await import('../helpers/db.mjs');

beforeAll(async () => {
  await resetDatabase();
  await seed();
});
afterAll(() => pool.end());

const login = (password) => api().post('/api/auth/login').send({ user_name: 'cashier_a', password, portal: 'cashier' });

describe('login rate limit', () => {
  it('does not count successful sign-ins, so a shift starting on the same Wi-Fi is not locked out', async () => {
    for (let i = 0; i < 15; i++) expect((await login(PASSWORD)).status).toBe(200);
  });

  it('blocks after 10 failed attempts', async () => {
    for (let i = 0; i < 10; i++) expect((await login('wrong')).status).toBe(401);
    const blocked = await login('wrong');
    expect(blocked.status).toBe(429);
    expect(blocked.body.message).toMatch(/Too many failed attempts/);
  });
});
