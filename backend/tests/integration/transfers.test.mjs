import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import {
  api, auth, pool, resetDatabase, seed, setStock, stockOf, ledgerMismatches, rows, count, msg,
} from '../helpers/db.mjs';

let s;
beforeEach(async () => {
  await resetDatabase();
  s = await seed(); // chicken: 5 kg at each branch. Salt exists at Branch A only.
});
afterAll(() => pool.end());

const OWNER = () => s.tokens.owner;
const A = () => s.tokens.cashierA;

const send = (body, token = OWNER()) => api().post('/api/transfers').set(auth(token)).send(body);
const list = (token = OWNER()) => api().get('/api/transfers').set(auth(token));
// chicken, Branch A to Branch B, unless a test changes something
const chicken = (extra = {}) => ({
  ingredient_id: s.ingredients.chicken, from_branch_id: s.branchA, to_branch_id: s.branchB, quantity: 2, ...extra,
});
const snapshot = async () => ({
  a: await stockOf(s.inv.chickenA),
  b: await stockOf(s.inv.chickenB),
  transfers: await count('stock_transfers'),
  ledger: await count('inventory_movements'),
});

describe('moving stock from one branch to another', () => {
  it('takes it from one branch, gives it to the other, and writes both ledger rows', async () => {
    const res = await send(chicken({ note: '  Weekend rush ' }));
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      ingredient_name: 'Chicken Thigh', unit: 'kg',
      from: { branch_id: s.branchA, branch_name: 'Branch A', quantity_on_hand: 3 },
      to: { branch_id: s.branchB, branch_name: 'Branch B', quantity_on_hand: 7 },
    });
    expect(res.body.transfer).toMatchObject({
      ingredient_id: s.ingredients.chicken, from_branch_id: s.branchA, to_branch_id: s.branchB,
      quantity: 2, note: 'Weekend rush', created_by: s.users.owner,
    });
    expect(await stockOf(s.inv.chickenA)).toBe(3);
    expect(await stockOf(s.inv.chickenB)).toBe(7);

    const id = res.body.transfer.transfer_id;
    const [out] = await rows(`SELECT * FROM inventory_movements WHERE inventory_id = $1 AND movement_type = 'transfer_out'`, [s.inv.chickenA]);
    const [inn] = await rows(`SELECT * FROM inventory_movements WHERE inventory_id = $1 AND movement_type = 'transfer_in'`, [s.inv.chickenB]);
    expect(out).toMatchObject({ reason: 'Sent to Branch B (Weekend rush)', reference_type: 'transfer', reference_id: id, performed_by: s.users.owner });
    expect(Number(out.quantity_delta)).toBe(-2);
    expect(Number(out.quantity_after)).toBe(3);
    expect(inn).toMatchObject({ reason: 'Received from Branch A (Weekend rush)', reference_type: 'transfer', reference_id: id });
    expect(Number(inn.quantity_delta)).toBe(2);
    expect(Number(inn.quantity_after)).toBe(7);
    expect(await ledgerMismatches()).toEqual([]);
  });

  it('works without a note, in the other direction, and with three decimals', async () => {
    const res = await send({ ingredient_id: s.ingredients.chicken, from_branch_id: s.branchB, to_branch_id: s.branchA, quantity: 0.125 });
    expect(res.status).toBe(201);
    expect(res.body.transfer.note).toBeNull();
    expect(await stockOf(s.inv.chickenA)).toBe(5.125);
    expect(await stockOf(s.inv.chickenB)).toBe(4.875);
    const [out] = await rows(`SELECT reason FROM inventory_movements WHERE movement_type = 'transfer_out'`);
    expect(out.reason).toBe('Sent to Branch A');
    expect(await ledgerMismatches()).toEqual([]);
  });

  it('can send everything a branch has, but not a gram more, and then changes nothing', async () => {
    const tooMuch = await send(chicken({ quantity: 5.001 }));
    expect(tooMuch.status).toBe(400);
    expect(msg(tooMuch)).toMatch(/Branch A only has 5 kg of Chicken Thigh/);

    const before = await snapshot();
    expect(before).toMatchObject({ a: 5, b: 5, transfers: 0 });

    expect((await send(chicken({ quantity: 5 }))).status).toBe(201);
    expect(await snapshot()).toMatchObject({ a: 0, b: 10, transfers: 1 });
    expect(await ledgerMismatches()).toEqual([]);
  });

  it('shows up in the low-stock alert of the branch that gave stock away', async () => {
    await send(chicken({ quantity: 3.5 })); // Branch A: 1.5 kg, at or below its level of 2
    const lowA = await api().get(`/api/branches/${s.branchA}/inventory/low-stock`).set(auth(OWNER()));
    const lowB = await api().get(`/api/branches/${s.branchB}/inventory/low-stock`).set(auth(OWNER()));
    expect(lowA.body.map((r) => r.ingredient_name)).toEqual(['Chicken Thigh']);
    expect(lowB.body).toEqual([]);
  });
});

describe('transfers that are refused change nothing', () => {
  it('needs both branches to track the ingredient', async () => {
    const before = await snapshot();
    const toUntracked = await send({ ingredient_id: s.ingredients.salt, from_branch_id: s.branchA, to_branch_id: s.branchB, quantity: 10 });
    expect(toUntracked.status).toBe(404);
    expect(msg(toUntracked)).toMatch(/receiving branch does not track/);

    const fromUntracked = await send({ ingredient_id: s.ingredients.salt, from_branch_id: s.branchB, to_branch_id: s.branchA, quantity: 10 });
    expect(fromUntracked.status).toBe(404);
    expect(msg(fromUntracked)).toMatch(/sending branch does not track/);

    expect((await send(chicken({ ingredient_id: 99999 }))).status).toBe(404);
    expect((await send(chicken({ to_branch_id: 99999 }))).status).toBe(404);
    expect(await snapshot()).toEqual(before);
    expect(await stockOf(s.inv.saltA)).toBe(1000);
  });

  it('refuses the same branch on both sides', async () => {
    const res = await send(chicken({ to_branch_id: s.branchA }));
    expect(res.status).toBe(400);
    expect(msg(res)).toMatch(/two different branches/);
  });

  it('refuses when either branch is deactivated', async () => {
    await pool.query('UPDATE branches SET is_active = false WHERE branch_id = $1', [s.branchB]);
    const toClosed = await send(chicken());
    expect(toClosed.status).toBe(400);
    expect(msg(toClosed)).toMatch(/Both branches must be active/);

    await pool.query('UPDATE branches SET is_active = true WHERE branch_id = $1', [s.branchB]);
    await pool.query('UPDATE branches SET is_active = false WHERE branch_id = $1', [s.branchA]);
    expect((await send(chicken())).status).toBe(400);
    expect(await snapshot()).toMatchObject({ a: 5, b: 5, transfers: 0 });
  });

  it('rejects numbers and ids that make no sense', async () => {
    const bad = async (extra) => (await send(chicken(extra))).status;
    for (const quantity of [0, -1, '2', null, 1.2345, 1_000_001]) expect(await bad({ quantity })).toBe(400);
    expect(await bad({ quantity: undefined })).toBe(400);
    for (const ingredient_id of [0, 'abc', 3_000_000_000, undefined]) expect(await bad({ ingredient_id })).toBe(400);
    for (const from_branch_id of [0, 'abc', 3_000_000_000, undefined]) expect(await bad({ from_branch_id })).toBe(400);
    for (const to_branch_id of [0, 'abc', 3_000_000_000, undefined]) expect(await bad({ to_branch_id })).toBe(400);
    expect(await bad({ note: 'x'.repeat(201) })).toBe(400);
    expect(await bad({ note: '<b>hi</b>' })).toBe(400);
    expect(await snapshot()).toMatchObject({ a: 5, b: 5, transfers: 0 });
  });

  it('is for the owner only', async () => {
    expect((await send(chicken(), A())).status).toBe(403);
    expect((await list(A())).status).toBe(403);
    expect((await api().post('/api/transfers').send(chicken())).status).toBe(401);
    expect((await api().get('/api/transfers')).status).toBe(401);
    expect(await snapshot()).toMatchObject({ a: 5, b: 5, transfers: 0 });
  });
});

describe('the transfer history', () => {
  it('lists the newest first, with names and numbers', async () => {
    await send(chicken({ quantity: 1, note: 'First' }));
    await send(chicken({ quantity: 3, note: 'Second' }));
    const res = await list();
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(2);
    expect(res.body[0]).toMatchObject({
      quantity: 3, note: 'Second', ingredient_name: 'Chicken Thigh', unit: 'kg',
      from_branch_name: 'Branch A', to_branch_name: 'Branch B', created_by_name: 'Olivia Owner',
    });
    expect(res.body[1].quantity).toBe(1);
  });

  it('shows at most the latest 20', async () => {
    for (let i = 0; i < 21; i += 1) {
      expect((await send(chicken({ quantity: 0.001 }))).status).toBe(201);
    }
    expect((await list()).body).toHaveLength(20);
    expect(await count('stock_transfers')).toBe(21);
  });
});

describe('two transfers at the same moment', () => {
  it('lets transfers in opposite directions pass each other without a deadlock', async () => {
    const results = await Promise.all([
      send(chicken({ quantity: 1 })),
      send(chicken({ from_branch_id: s.branchB, to_branch_id: s.branchA, quantity: 1 })),
    ]);
    expect(results.map((r) => r.status)).toEqual([201, 201]);
    expect(await snapshot()).toMatchObject({ a: 5, b: 5, transfers: 2 });
    expect(await ledgerMismatches()).toEqual([]);
  });

  it('lets only one of two transfers take the same stock', async () => {
    const results = await Promise.all([send(chicken({ quantity: 3 })), send(chicken({ quantity: 3 }))]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 400]);
    expect(await snapshot()).toMatchObject({ a: 2, b: 8, transfers: 1 });
    expect(await ledgerMismatches()).toEqual([]);
  });

  it('stays balanced after a burst of transfers both ways', async () => {
    const burst = Array.from({ length: 6 }, (_, i) =>
      send(i % 2 === 0 ? chicken({ quantity: 0.5 }) : chicken({ from_branch_id: s.branchB, to_branch_id: s.branchA, quantity: 0.25 })));
    expect((await Promise.all(burst)).every((r) => r.status === 201)).toBe(true);
    expect(await stockOf(s.inv.chickenA)).toBe(5 - 3 * 0.5 + 3 * 0.25);
    expect(await stockOf(s.inv.chickenB)).toBe(5 + 3 * 0.5 - 3 * 0.25);
    expect(await ledgerMismatches()).toEqual([]);
  });
});

// This fails today. It passes after the fix described with this file: the receiving branch's total can pass the
// column limit (9,999,999), which reaches the database and comes back as a 500 error.
describe('known gap: fails until the receiving total is checked', () => {
  it('answers 400 when the transfer would push the receiving branch past the column limit', async () => {
    await setStock(s.inv.chickenB, 9_999_999);
    const res = await send(chicken({ quantity: 10 }));
    expect(res.status).toBe(400);
    expect(await stockOf(s.inv.chickenA)).toBe(5);
    expect(await stockOf(s.inv.chickenB)).toBe(9_999_999);
  });
});
