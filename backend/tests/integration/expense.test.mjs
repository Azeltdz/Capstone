import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { api, auth, pool, resetDatabase, seed, rows, count, msg, clearUserCache } from '../helpers/db.mjs';
import { requireSrc } from '../helpers/native.mjs';

const { manilaToday, shiftDate } = requireSrc('utils/dates');

let s;
beforeEach(async () => {
  await resetDatabase();
  s = await seed();
});
afterAll(() => pool.end());

const OWNER = () => s.tokens.owner;
const A = () => s.tokens.cashierA;
const B = () => s.tokens.cashierB;

const add = (token, body) => api().post('/api/expenses').set(auth(token)).send(body);
const list = (token, qs = '') => api().get(`/api/expenses${qs}`).set(auth(token));
const expense = (extra = {}) => ({ description: 'Disposable teacups and packing boxes', category: 'packaging', amount: 3538, ...extra });
const saved = () => rows(`SELECT *, expense_date::text AS expense_day FROM expenses ORDER BY expense_id`);
const today = () => manilaToday();
const yesterday = () => shiftDate(manilaToday(), -1);

describe('adding an expense', () => {
  it('records the workflow example under the cashier\'s own branch and name', async () => {
    const res = await add(A(), expense({ notes: 'For the weekend orders' }));
    expect(res.status).toBe(201);
    expect(res.body.message).toBe('Expense added');
    expect(res.body.expense).toMatchObject({
      branch_id: s.branchA, recorded_by: s.users.cashierA, description: 'Disposable teacups and packing boxes',
      category: 'packaging', notes: 'For the weekend orders',
    });
    expect(Number(res.body.expense.amount)).toBe(3538);

    const [row] = await saved();
    expect(row.expense_day).toBe(today()); // no date given, so today in Manila
    expect(Number(row.amount)).toBe(3538);
  });

  it('is not a sale: no order, no stock change', async () => {
    await add(A(), expense());
    expect(await count('transactions')).toBe(0);
    expect(await count('inventory_movements', `movement_type <> 'opening'`)).toBe(0);
    const orders = await api().get('/api/orders').set(auth(A()));
    expect(orders.body).toEqual([]);
  });

  it('uses the cashier\'s branch and ignores a branch or a recorder the browser claims', async () => {
    const res = await add(A(), expense({ branch_id: s.branchB, recorded_by: s.users.owner }));
    expect(res.status).toBe(201);
    expect(res.body.expense).toMatchObject({ branch_id: s.branchA, recorded_by: s.users.cashierA });
  });

  it('lets the owner record an expense for a named branch', async () => {
    const res = await add(OWNER(), expense({ branch_id: s.branchB }));
    expect(res.status).toBe(201);
    expect(res.body.expense).toMatchObject({ branch_id: s.branchB, recorded_by: s.users.owner });
  });

  it('asks the owner for a branch, and refuses one that does not exist', async () => {
    const none = await add(OWNER(), expense());
    expect(none.status).toBe(400);
    expect(msg(none)).toMatch(/branch_id is required/);
    expect((await add(OWNER(), expense({ branch_id: 99999 }))).status).toBe(404);
    expect(await count('expenses')).toBe(0);
  });

  it('accepts a past date and today, and treats an empty date as today', async () => {
    expect((await add(A(), expense({ expense_date: yesterday() }))).status).toBe(201);
    expect((await add(A(), expense({ expense_date: today() }))).status).toBe(201);
    expect((await add(A(), expense({ expense_date: '' }))).status).toBe(201);
    expect((await saved()).map((r) => r.expense_day)).toEqual([yesterday(), today(), today()]);
  });

  it('refuses a future date and a date in the wrong format', async () => {
    const tomorrow = await add(A(), expense({ expense_date: shiftDate(today(), 1) }));
    expect(tomorrow.status).toBe(400);
    expect(msg(tomorrow)).toMatch(/can't be in the future/);
    for (const expense_date of ['11/06/2026', '2026-11-9', 'yesterday', '20261106']) {
      expect((await add(A(), expense({ expense_date }))).status).toBe(400);
    }
    expect(await count('expenses')).toBe(0);
  });

  it('checks the description: 2 to 120 characters, trimmed, no markup', async () => {
    const bad = async (description) => (await add(A(), expense({ description }))).status;
    expect(await bad('x')).toBe(400);
    expect(await bad('   ')).toBe(400);
    expect(await bad(12345)).toBe(400);
    expect(await bad('x'.repeat(121))).toBe(400);
    expect(await bad('<script>alert(1)</script>')).toBe(400);
    expect(await bad(undefined)).toBe(400);
    expect(await bad('ab')).toBe(201);
    expect(await bad('x'.repeat(120))).toBe(201);

    const trimmed = await add(A(), expense({ description: '  Teacups  ' }));
    expect(trimmed.body.expense.description).toBe('Teacups');
  });

  it('only accepts the five categories', async () => {
    for (const category of ['supplies', 'packaging', 'utilities', 'maintenance', 'other']) {
      expect((await add(A(), expense({ category }))).status).toBe(201);
    }
    for (const category of ['food', 'Supplies', '', undefined]) {
      expect((await add(A(), expense({ category }))).status).toBe(400);
    }
    expect(await count('expenses')).toBe(5);
  });

  it('only accepts a peso amount above zero with at most 2 decimals', async () => {
    const bad = async (amount) => (await add(A(), expense({ amount }))).status;
    for (const amount of [0, -1, '100', null, 1.005, 10_000_000, Number.NaN]) expect(await bad(amount)).toBe(400);
    expect(await bad(undefined)).toBe(400);
    for (const amount of [0.01, 19.99, 3538, 9_999_999.99]) expect(await bad(amount)).toBe(201);
    expect((await saved()).map((r) => Number(r.amount))).toEqual([0.01, 19.99, 3538, 9999999.99]);
  });

  it('checks the notes: optional, up to 250 characters, no markup', async () => {
    expect((await add(A(), expense({ notes: 'x'.repeat(250) }))).status).toBe(201);
    expect((await add(A(), expense({ notes: 'x'.repeat(251) }))).status).toBe(400);
    expect((await add(A(), expense({ notes: '<b>hi</b>' }))).status).toBe(400);
    expect((await add(A(), expense({ notes: 12345 }))).status).toBe(400);
    const empty = await add(A(), expense({ notes: '' }));
    expect(empty.status).toBe(201);
    expect(empty.body.expense.notes).toBeNull();
  });

  it('needs a sign-in, and a cashier whose branch is closed is signed out', async () => {
    expect((await api().post('/api/expenses').send(expense())).status).toBe(401);
    await pool.query('UPDATE branches SET is_active = false WHERE branch_id = $1', [s.branchA]);
    clearUserCache();
    const res = await add(A(), expense());
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('BRANCH_INACTIVE');
    expect(await count('expenses')).toBe(0);
  });
});

describe('listing expenses', () => {
  async function threeExpenses() {
    await add(A(), expense({ description: 'Cashier A teacups' }));
    await add(B(), expense({ description: 'Cashier B boxes', category: 'supplies', amount: 120 }));
    await add(OWNER(), expense({ description: 'Owner paid electricity', category: 'utilities', amount: 5000, branch_id: s.branchA }));
  }

  it('shows a cashier their own branch only, with names and a Manila time', async () => {
    await threeExpenses();
    const res = await list(A());
    expect(res.status).toBe(200);
    expect(res.body.map((e) => e.description).sort()).toEqual(['Cashier A teacups', 'Owner paid electricity']);
    expect(res.body.every((e) => e.branch_id === s.branchA)).toBe(true);
    const mine = res.body.find((e) => e.description === 'Cashier A teacups');
    expect(mine).toMatchObject({ recorded_by_name: 'Ana Cashier', branch_name: 'Branch A' });
    expect(mine.created_at_manila).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    expect(mine.created_at_manila.startsWith(today())).toBe(true);
  });

  it('ignores a branch a cashier asks for', async () => {
    await threeExpenses();
    const res = await list(A(), `?branch_id=${s.branchB}`);
    expect(res.body.every((e) => e.branch_id === s.branchA)).toBe(true);
    expect(res.body).toHaveLength(2);
  });

  it('shows the owner every branch, or one branch when asked', async () => {
    await threeExpenses();
    expect((await list(OWNER())).body).toHaveLength(3);
    const onlyB = await list(OWNER(), `?branch_id=${s.branchB}`);
    expect(onlyB.body.map((e) => e.description)).toEqual(['Cashier B boxes']);
    expect(onlyB.body[0].branch_name).toBe('Branch B');
  });

  it('filters by the expense date', async () => {
    await add(A(), expense({ description: 'Old one', expense_date: yesterday() }));
    await add(A(), expense({ description: 'New one' }));
    expect((await list(A(), `?date=${yesterday()}`)).body.map((e) => e.description)).toEqual(['Old one']);
    expect((await list(A(), `?date=${today()}`)).body.map((e) => e.description)).toEqual(['New one']);
    expect((await list(A(), `?date=${shiftDate(today(), -30)}`)).body).toEqual([]);
  });

  it('lists the newest expense date first, then the most recently entered', async () => {
    await add(A(), expense({ description: 'Yesterday', expense_date: yesterday() }));
    await add(A(), expense({ description: 'Today first' }));
    await add(A(), expense({ description: 'Today second' }));
    expect((await list(A())).body.map((e) => e.description)).toEqual(['Today second', 'Today first', 'Yesterday']);
  });

  it('returns at most 500 rows', async () => {
    await pool.query(
      `INSERT INTO expenses (branch_id, recorded_by, description, category, amount)
       SELECT $1::int, $2::int, 'Bulk ' || g, 'other', 1 FROM generate_series(1, 501) g`,
      [s.branchA, s.users.cashierA]
    );
    expect((await list(A())).body).toHaveLength(500);
  });

  it('refuses a date in the wrong format, and needs a sign-in', async () => {
    expect((await list(A(), '?date=abc')).status).toBe(400);
    expect((await list(A(), '?date=11-06-2026')).status).toBe(400);
    expect((await api().get('/api/expenses')).status).toBe(401);
  });
});

// These fail today. Each passes after the fixes described with this file: a date that does not exist
// (such as 30 February) and a branch id that is not a number reach the database and come back as a 500 error.
describe('known gaps: each fails until the checks are added', () => {
  it('answers 400 for a date that does not exist when adding', async () => {
    expect((await add(A(), expense({ expense_date: '2026-02-30' }))).status).toBe(400);
  });

  it('answers 400 for a date that does not exist when listing', async () => {
    expect((await list(A(), '?date=2026-02-30')).status).toBe(400);
  });

  it('answers 400 for a branch id that is not a number', async () => {
    expect((await add(OWNER(), expense({ branch_id: 'abc' }))).status).toBe(400);
    expect((await add(OWNER(), expense({ branch_id: 3_000_000_000 }))).status).toBe(400);
    expect((await list(OWNER(), '?branch_id=abc')).status).toBe(400);
  });
});