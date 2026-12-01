import { describe, it, expect, beforeEach } from 'vitest';
import { api, auth, pool, rows, count, msg, resetDatabase, seed, manilaTime, setHours } from '../helpers/db.mjs';

// Branch routes: listing, reading one, the owner summary, create, edit, delete.
// Expectations come from branchRoutes, branchController, branchModel and branchValidators.

let s;
beforeEach(async () => {
  await resetDatabase();
  s = await seed();
});

const owner = () => auth(s.tokens.owner);
const createBranch = (body) => api().post('/api/branches').set(owner()).send(body);
const editBranch = (id, body) => api().put(`/api/branches/${id}`).set(owner()).send(body);
const branchRow = async (id) => (await rows('SELECT * FROM branches WHERE branch_id = $1', [id]))[0];

// A sale row written straight into the database (the order screens are tested elsewhere).
const addSale = (branchId, cashierId, total, { status = 'paid', when = new Date() } = {}) =>
  pool.query(
    `INSERT INTO transactions (branch_id, cashier_id, order_type, total_amount, status, order_status, transaction_at)
     VALUES ($1, $2, 'take-out', $3, $4, $5, $6)`,
    [branchId, cashierId, total, status, status === 'paid' ? 'completed' : status === 'unpaid' ? 'pending' : 'voided', when]
  );

describe('listing branches', () => {
  it('the owner sees every branch, including closed ones, oldest first', async () => {
    await pool.query('UPDATE branches SET is_active = false WHERE branch_id = $1', [s.branchB]);
    const res = await api().get('/api/branches').set(owner());
    expect(res.status).toBe(200);
    expect(res.body.map((b) => b.branch_id)).toEqual([s.branchA, s.branchB]);
  });

  it('a cashier sees only their own branch', async () => {
    const a = await api().get('/api/branches').set(auth(s.tokens.cashierA));
    expect(a.status).toBe(200);
    expect(a.body.map((b) => b.branch_id)).toEqual([s.branchA]);

    const b = await api().get('/api/branches').set(auth(s.tokens.cashierB));
    expect(b.body.map((x) => x.branch_id)).toEqual([s.branchB]);
  });

  it('a kitchen account sees only its own branch', async () => {
    const res = await api().get('/api/branches').set(auth(s.tokens.kitchenA));
    expect(res.status).toBe(200);
    expect(res.body.map((b) => b.branch_id)).toEqual([s.branchA]);
  });

  it('refuses a request with no sign-in', async () => {
    const res = await api().get('/api/branches');
    expect(res.status).toBe(401);
  });
});

describe('reading one branch', () => {
  it('the owner can read any branch', async () => {
    const res = await api().get(`/api/branches/${s.branchB}`).set(owner());
    expect(res.status).toBe(200);
    expect(res.body.branch_name).toBe('Branch B');
  });

  it('a cashier can read their own branch', async () => {
    const res = await api().get(`/api/branches/${s.branchA}`).set(auth(s.tokens.cashierA));
    expect(res.status).toBe(200);
    expect(res.body.branch_id).toBe(s.branchA);
  });

  it('a cashier cannot read another branch', async () => {
    const res = await api().get(`/api/branches/${s.branchB}`).set(auth(s.tokens.cashierA));
    expect(res.status).toBe(403);
  });

  it('a kitchen account cannot read another branch', async () => {
    const res = await api().get(`/api/branches/${s.branchB}`).set(auth(s.tokens.kitchenA));
    expect(res.status).toBe(403);
  });

  it('answers 404 for a branch that does not exist', async () => {
    const res = await api().get('/api/branches/9999').set(owner());
    expect(res.status).toBe(404);
    expect(msg(res)).toBe('Branch not found');
  });
});

describe('owner summary', () => {
  const summary = async () => {
    const res = await api().get('/api/branches/summary').set(owner());
    expect(res.status).toBe(200);
    return Object.fromEntries(res.body.map((b) => [b.branch_id, b]));
  };

  it('lists the branches by name with the extra summary fields', async () => {
    const res = await api().get('/api/branches/summary').set(owner());
    expect(res.status).toBe(200);
    expect(res.body.map((b) => b.branch_name)).toEqual(['Branch A', 'Branch B']);
    for (const b of res.body) {
      expect(typeof b.flagged).toBe('boolean');
      expect(Number.isFinite(Number(b.staff_count))).toBe(true);
      expect(Number.isFinite(Number(b.sales_today))).toBe(true);
    }
  });

  it('counts only paid sales made today as sales today', async () => {
    const twoDaysAgo = new Date(Date.now() - 2 * 86400000);
    await addSale(s.branchA, s.users.cashierA, 100);
    await addSale(s.branchA, s.users.cashierA, 50.5);
    await addSale(s.branchA, s.users.cashierA, 999, { status: 'unpaid' });
    await addSale(s.branchA, s.users.cashierA, 888, { status: 'voided' });
    await addSale(s.branchA, s.users.cashierA, 777, { when: twoDaysAgo });
    await addSale(s.branchB, s.users.cashierB, 20);

    const by = await summary();
    expect(Number(by[s.branchA].sales_today)).toBe(150.5);
    expect(Number(by[s.branchB].sales_today)).toBe(20);
  });

  it('shows 0 sales for a branch with no sales', async () => {
    const by = await summary();
    expect(Number(by[s.branchA].sales_today)).toBe(0);
  });

  it('staff count matches the active staff of the branch and drops when someone is made inactive', async () => {
    const expected = await count('users', 'branch_id = $1 AND is_active = true', [s.branchA]);
    const before = await summary();
    expect(Number(before[s.branchA].staff_count)).toBe(expected);

    await pool.query('UPDATE users SET is_active = false WHERE user_id = $1', [s.users.cashierA]);
    const after = await summary();
    expect(Number(after[s.branchA].staff_count)).toBe(expected - 1);
  });

  it('is for the owner only', async () => {
    expect((await api().get('/api/branches/summary').set(auth(s.tokens.cashierA))).status).toBe(403);
    expect((await api().get('/api/branches/summary').set(auth(s.tokens.kitchenA))).status).toBe(403);
    expect((await api().get('/api/branches/summary')).status).toBe(401);
  });
});

describe('creating a branch', () => {
  it('creates a branch that starts open, with no tables', async () => {
    const res = await createBranch({ branch_name: 'Branch C', location: 'Marikina', contact_number: '0917' });
    expect(res.status).toBe(201);
    expect(res.body.message).toBe('Branch created');
    expect(res.body.branch).toMatchObject({ branch_name: 'Branch C', location: 'Marikina', is_active: true, table_count: 0 });
    expect(res.body.branch.opens_at).toBeNull();
    expect(res.body.branch.closes_at).toBeNull();
    expect(await count('branches')).toBe(3);
  });

  it('keeps opening and closing times when both are given', async () => {
    const res = await createBranch({ branch_name: 'Branch C', opens_at: '09:00', closes_at: '22:00' });
    expect(res.status).toBe(201);
    expect(res.body.branch.opens_at).toBe('09:00:00');
    expect(res.body.branch.closes_at).toBe('22:00:00');
  });

  it('treats empty times as "no limit"', async () => {
    const res = await createBranch({ branch_name: 'Branch C', opens_at: '', closes_at: '' });
    expect(res.status).toBe(201);
    expect(res.body.branch.opens_at).toBeNull();
    expect(res.body.branch.closes_at).toBeNull();
  });

  it('refuses a missing name', async () => {
    const res = await createBranch({ location: 'Nowhere' });
    expect(res.status).toBe(400);
    expect(msg(res)).toContain('branch_name is required');
    expect(await count('branches')).toBe(2);
  });

  it.each([
    [{ opens_at: '9am', closes_at: '22:00' }, 'Opening time must look like 09:00'],
    [{ opens_at: '09:00', closes_at: '25:00' }, 'Closing time must look like 22:00'],
    [{ opens_at: '09:00' }, 'Set both an opening and a closing time'],
    [{ closes_at: '22:00' }, 'Set both an opening and a closing time'],
    [{ opens_at: '09:00', closes_at: '09:00' }, 'cannot be the same'],
    [{ opens_at: '00:00', closes_at: '21:00' }, 'longer than 20 hours'],
    [{ opens_at: '06:00', closes_at: '03:00' }, 'longer than 20 hours'],
  ])('refuses bad opening hours %j', async (hours, text) => {
    const res = await createBranch({ branch_name: 'Branch C', ...hours });
    expect(res.status).toBe(400);
    expect(msg(res)).toContain(text);
    expect(await count('branches')).toBe(2);
  });

  it.each([
    ['an overnight shift', '18:00', '02:00'],
    ['a shift of exactly 20 hours', '09:00', '05:00'],
  ])('accepts %s', async (_name, opens, closes) => {
    const res = await createBranch({ branch_name: 'Branch C', opens_at: opens, closes_at: closes });
    expect(res.status).toBe(201);
  });

  it('is for the owner only', async () => {
    expect((await api().post('/api/branches').set(auth(s.tokens.cashierA)).send({ branch_name: 'X' })).status).toBe(403);
    expect((await api().post('/api/branches').set(auth(s.tokens.kitchenA)).send({ branch_name: 'X' })).status).toBe(403);
    expect((await api().post('/api/branches').send({ branch_name: 'X' })).status).toBe(401);
    expect(await count('branches')).toBe(2);
  });
});

describe('editing a branch', () => {
  it('changes name, location and contact number', async () => {
    const res = await editBranch(s.branchA, { branch_name: 'Renamed', location: 'Pasig', contact_number: '0917' });
    expect(res.status).toBe(200);
    expect(res.body.message).toBe('Branch updated');
    expect(res.body.branch).toMatchObject({ branch_name: 'Renamed', location: 'Pasig', contact_number: '0917' });
  });

  it('leaves fields that were not sent as they were', async () => {
    await setHours(s.branchA, '08:00', '20:00');
    const res = await editBranch(s.branchA, { branch_name: 'Renamed' });
    expect(res.status).toBe(200);
    expect(res.body.branch.location).toBe('Antipolo');
    expect(res.body.branch.is_active).toBe(true);
    expect(res.body.branch.opens_at).toBe('08:00:00');
    expect(res.body.branch.closes_at).toBe('20:00:00');
  });

  it('sets new opening hours', async () => {
    const res = await editBranch(s.branchA, { opens_at: '08:00', closes_at: '20:00' });
    expect(res.status).toBe(200);
    expect(res.body.branch.opens_at).toBe('08:00:00');
    expect(res.body.branch.closes_at).toBe('20:00:00');
  });

  it.each([
    ['null', null],
    ['an empty text', ''],
  ])('clears the hours when both are sent as %s', async (_name, empty) => {
    await setHours(s.branchA, '08:00', '20:00');
    const res = await editBranch(s.branchA, { opens_at: empty, closes_at: empty });
    expect(res.status).toBe(200);
    expect(res.body.branch.opens_at).toBeNull();
    expect(res.body.branch.closes_at).toBeNull();
  });

  it('refuses only one of the two times and changes nothing', async () => {
    const res = await editBranch(s.branchA, { opens_at: '08:00' });
    expect(res.status).toBe(400);
    expect(msg(res)).toContain('Set both an opening and a closing time');
    expect((await branchRow(s.branchA)).opens_at).toBeNull();
  });

  it('refuses an is_active value that is not true or false', async () => {
    const res = await editBranch(s.branchA, { is_active: 'maybe' });
    expect(res.status).toBe(400);
    expect((await branchRow(s.branchA)).is_active).toBe(true);
  });

  it('answers 404 for a branch that does not exist', async () => {
    const res = await editBranch(9999, { branch_name: 'Ghost' });
    expect(res.status).toBe(404);
    expect(msg(res)).toBe('Branch not found');
  });

  it('is for the owner only', async () => {
    expect((await api().put(`/api/branches/${s.branchA}`).set(auth(s.tokens.cashierA)).send({ branch_name: 'Hacked' })).status).toBe(403);
    expect((await api().put(`/api/branches/${s.branchA}`).set(auth(s.tokens.kitchenA)).send({ branch_name: 'Hacked' })).status).toBe(403);
    expect((await api().put(`/api/branches/${s.branchA}`).send({ branch_name: 'Hacked' })).status).toBe(401);
    expect((await branchRow(s.branchA)).branch_name).toBe('Branch A');
  });

  it('closing a branch signs its staff out at once, and opening it lets them back in', async () => {
    const staff = [auth(s.tokens.cashierA), auth(s.tokens.kitchenA)];
    for (const h of staff) expect((await api().get('/api/branches').set(h)).status).toBe(200); // warms the remembered-user cache

    expect((await editBranch(s.branchA, { is_active: false })).status).toBe(200);
    for (const h of staff) expect([401, 403]).toContain((await api().get('/api/branches').set(h)).status);
    expect((await api().get('/api/branches').set(owner())).status).toBe(200); // the owner is not tied to a branch

    expect((await editBranch(s.branchA, { is_active: true })).status).toBe(200);
    for (const h of staff) expect((await api().get('/api/branches').set(h)).status).toBe(200);
  });

  it('moving the opening hours to a time that has passed signs the cashier out at once', async () => {
    const cashier = auth(s.tokens.cashierA);
    expect((await api().get('/api/branches').set(cashier)).status).toBe(200);

    // A one-hour window that ended 4 hours ago. Cashiers get 60 minutes after closing, so "now" is well outside it.
    const res = await editBranch(s.branchA, { opens_at: manilaTime(-300), closes_at: manilaTime(-240) });
    expect(res.status).toBe(200);
    expect([401, 403]).toContain((await api().get('/api/branches').set(cashier)).status);

    expect((await editBranch(s.branchA, { opens_at: null, closes_at: null })).status).toBe(200);
    expect((await api().get('/api/branches').set(cashier)).status).toBe(200);
  });
});

describe('deleting a branch', () => {
  it('answers 404 for a branch that does not exist', async () => {
    const res = await api().delete('/api/branches/9999').set(owner());
    expect(res.status).toBe(404);
    expect(msg(res)).toBe('Branch not found');
  });

  it('refuses to delete a branch that is still active', async () => {
    const created = await createBranch({ branch_name: 'Branch C' });
    const id = created.body.branch.branch_id;

    const res = await api().delete(`/api/branches/${id}`).set(owner());
    expect(res.status).toBe(400);
    expect(msg(res)).toBe('Branch must be deactivated before it can be deleted.');
    expect(await branchRow(id)).toBeTruthy();
  });

  it('deletes a closed branch that was never used', async () => {
    const created = await createBranch({ branch_name: 'Branch C' });
    const id = created.body.branch.branch_id;
    await editBranch(id, { is_active: false });

    const res = await api().delete(`/api/branches/${id}`).set(owner());
    expect(res.status).toBe(200);
    expect(res.body.message).toBe('Branch deleted');
    expect(await branchRow(id)).toBeUndefined();
    expect((await api().get(`/api/branches/${id}`).set(owner())).status).toBe(404);
  });

  it('refuses to delete a closed branch that has staff, tables, stock or sales', async () => {
    await addSale(s.branchB, s.users.cashierB, 100);
    await editBranch(s.branchB, { is_active: false });

    const res = await api().delete(`/api/branches/${s.branchB}`).set(owner());
    expect(res.status).toBe(400);
    expect(msg(res)).toContain('still has staff, tables, inventory, or transaction records');
    expect(await branchRow(s.branchB)).toBeTruthy();
    expect(await count('inventory', 'branch_id = $1', [s.branchB])).toBeGreaterThan(0);
  });

  it('is for the owner only', async () => {
    // A closed branch nobody works at, so the cashier and kitchen accounts below stay signed in.
    const created = await createBranch({ branch_name: 'Branch C' });
    const id = created.body.branch.branch_id;
    await editBranch(id, { is_active: false });

    expect((await api().delete(`/api/branches/${id}`).set(auth(s.tokens.cashierA))).status).toBe(403);
    expect((await api().delete(`/api/branches/${id}`).set(auth(s.tokens.kitchenA))).status).toBe(403);
    expect((await api().delete(`/api/branches/${id}`)).status).toBe(401);
    expect(await branchRow(id)).toBeTruthy();
  });
});

describe('known gaps: each fails until the matching fix is applied', () => {
  it('refuses a new branch whose name is only spaces', async () => {
    const res = await createBranch({ branch_name: '   ' });
    expect(res.status).toBe(400);
    expect(await count('branches')).toBe(2);
  });

  it.each([['only spaces', '   '], ['empty', '']])('refuses renaming a branch to a name that is %s', async (_n, name) => {
    const res = await editBranch(s.branchA, { branch_name: name });
    expect(res.status).toBe(400);
    expect((await branchRow(s.branchA)).branch_name).toBe('Branch A');
  });

  const call = { get: (id) => api().get(`/api/branches/${id}`).set(owner()),
                 put: (id) => editBranch(id, { branch_name: 'X' }),
                 delete: (id) => api().delete(`/api/branches/${id}`).set(owner()) };

  for (const method of ['get', 'put', 'delete']) {
    it.each(['abc', '1.5', '3000000000'])(`${method.toUpperCase()} with branch id %s answers 400 or 404, never a server error`, async (id) => {
      const res = await call[method](id);
      expect([400, 404]).toContain(res.status);
    });
  }
});