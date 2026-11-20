import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import {
  api, auth, pool, resetDatabase, seed, setStock, stockOf, ledgerMismatches, rows, count, msg,
} from '../helpers/db.mjs';

let s;
beforeEach(async () => {
  await resetDatabase();
  s = await seed(); // Chicken 5 kg (reorder 2), Soy 2 L (0.5), Salt 1000 g (200, Branch A only); Branch B has chicken and soy
});
afterAll(() => pool.end());

const OWNER = () => s.tokens.owner;
const A = () => s.tokens.cashierA;

const get = (token, url) => api().get(url).set(auth(token));
const post = (token, url, body = {}) => api().post(url).set(auth(token)).send(body);
const put = (token, url, body = {}) => api().put(url).set(auth(token)).send(body);
const del = (token, url) => api().delete(url).set(auth(token));

const move = (id, body, token = OWNER()) => post(token, `/api/inventory/${id}/movements`, body);
const movementsOf = (id) => rows('SELECT * FROM inventory_movements WHERE inventory_id = $1 ORDER BY movement_id', [id]);
const history = (id, qs = '') => get(OWNER(), `/api/inventory/${id}/movements${qs}`);
const newIngredient = async (name = 'Pepper', unit = 'g') =>
  (await rows(`INSERT INTO ingredients (ingredient_name, unit, unit_cost) VALUES ($1, $2, 2) RETURNING ingredient_id`, [name, unit]))[0].ingredient_id;
const createRecord = (branchId, body, token = OWNER()) => post(token, `/api/branches/${branchId}/inventory`, body);
const orderAdobo = (quantity = 1) =>
  post(A(), '/api/orders', { order_type: 'take-out', payment_method: 'cash', items: [{ item_id: s.items.adobo, quantity }] });

describe('reading stock', () => {
  it("lists a branch's stock alphabetically with the ingredient details", async () => {
    const res = await get(OWNER(), `/api/branches/${s.branchA}/inventory`);
    expect(res.status).toBe(200);
    expect(res.body.map((r) => r.ingredient_name)).toEqual(['Chicken Thigh', 'Salt', 'Soy Sauce']);
    expect(res.body[0]).toMatchObject({ inventory_id: s.inv.chickenA, branch_id: s.branchA, unit: 'kg' });
    expect(Number(res.body[0].quantity_on_hand)).toBe(5);
    expect(Number(res.body[0].reorder_threshold)).toBe(2);
    expect(Number(res.body[0].unit_cost)).toBe(180);
  });

  it('lets a cashier read their own branch only, and the owner any branch', async () => {
    expect((await get(A(), `/api/branches/${s.branchA}/inventory`)).status).toBe(200);
    expect((await get(A(), `/api/branches/${s.branchB}/inventory`)).status).toBe(403);
    expect((await get(OWNER(), `/api/branches/${s.branchB}/inventory`)).status).toBe(200);
    expect((await get(OWNER(), '/api/branches/99999/inventory')).status).toBe(404);
    expect((await api().get(`/api/branches/${s.branchA}/inventory`)).status).toBe(401);
  });

  it('lists every branch at once for the owner only', async () => {
    const res = await get(OWNER(), '/api/inventory');
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(5);
    expect(res.body.every((r) => typeof r.branch_name === 'string')).toBe(true);
    expect((await get(A(), '/api/inventory')).status).toBe(403);
  });
});

describe('low-stock alerts', () => {
  const lowOf = async (branchId) => (await get(OWNER(), `/api/branches/${branchId}/inventory/low-stock`)).body;

  it('alerts at or below the reorder level, not above it, most urgent first', async () => {
    expect(await lowOf(s.branchA)).toEqual([]);

    await setStock(s.inv.chickenA, 2.001);
    expect(await lowOf(s.branchA)).toEqual([]);

    await setStock(s.inv.chickenA, 2); // exactly at the level counts as low
    expect((await lowOf(s.branchA)).map((r) => r.ingredient_name)).toEqual(['Chicken Thigh']);

    await setStock(s.inv.soyA, 0.2); // further below its level (0.5) than chicken is
    const low = await lowOf(s.branchA);
    expect(low.map((r) => r.ingredient_name)).toEqual(['Soy Sauce', 'Chicken Thigh']);
    expect(low[0]).toMatchObject({ unit: 'L', branch_id: s.branchA });
  });

  it('appears after a sale takes the stock down, and clears after a delivery', async () => {
    await setStock(s.inv.chickenA, 2.2);
    expect((await orderAdobo(1)).status).toBe(201); // 2.2 - 0.25 = 1.95
    expect((await lowOf(s.branchA)).map((r) => r.ingredient_name)).toEqual(['Chicken Thigh']);

    expect((await move(s.inv.chickenA, { type: 'restock', quantity: 5 })).status).toBe(201);
    expect(await lowOf(s.branchA)).toEqual([]);
  });

  it('the all-branch list shows only active branches, with names', async () => {
    await setStock(s.inv.chickenA, 1);
    await setStock(s.inv.chickenB, 1);
    const both = (await get(OWNER(), '/api/inventory/low-stock')).body;
    expect(both.map((r) => r.branch_name).sort()).toEqual(['Branch A', 'Branch B']);

    await pool.query('UPDATE branches SET is_active = false WHERE branch_id = $1', [s.branchB]);
    const active = (await get(OWNER(), '/api/inventory/low-stock')).body;
    expect(active.map((r) => r.branch_name)).toEqual(['Branch A']);
  });

  it('keeps cashiers to their own branch, and the flat list to the owner', async () => {
    expect((await get(A(), `/api/branches/${s.branchA}/inventory/low-stock`)).status).toBe(200);
    expect((await get(A(), `/api/branches/${s.branchB}/inventory/low-stock`)).status).toBe(403);
    expect((await get(A(), '/api/inventory/low-stock')).status).toBe(403);
    expect(await lowOf(99999)).toEqual([]); // an unknown branch simply has nothing low
  });
});

describe('creating a stock record', () => {
  it('creates the record and its opening ledger row', async () => {
    const pepper = await newIngredient();
    const res = await createRecord(s.branchB, { ingredient_id: pepper, quantity_on_hand: 500, reorder_threshold: 100 });
    expect(res.status).toBe(201);
    expect(res.body.entry).toMatchObject({ branch_id: s.branchB, ingredient_id: pepper });
    expect(Number(res.body.entry.quantity_on_hand)).toBe(500);

    const ledger = await movementsOf(res.body.entry.inventory_id);
    expect(ledger).toHaveLength(1);
    expect(ledger[0]).toMatchObject({ movement_type: 'opening', reason: 'Stock record created', performed_by: s.users.owner });
    expect(Number(ledger[0].quantity_delta)).toBe(500);
    expect(Number(ledger[0].quantity_after)).toBe(500);
    expect(await ledgerMismatches()).toEqual([]);
  });

  it('starts at zero when no quantity is given', async () => {
    const res = await createRecord(s.branchB, { ingredient_id: await newIngredient(), reorder_threshold: 50 });
    expect(res.status).toBe(201);
    expect(Number(res.body.entry.quantity_on_hand)).toBe(0);
    expect(await ledgerMismatches()).toEqual([]);
  });

  it('refuses a second record for the same ingredient at the same branch', async () => {
    const res = await createRecord(s.branchA, { ingredient_id: s.ingredients.chicken, reorder_threshold: 1 });
    expect(res.status).toBe(409);
    expect(msg(res)).toMatch(/already has an inventory record/);
  });

  it('refuses an unknown ingredient or branch', async () => {
    expect((await createRecord(s.branchB, { ingredient_id: 99999, reorder_threshold: 1 })).status).toBe(404);
    expect((await createRecord(99999, { ingredient_id: s.ingredients.salt, reorder_threshold: 1 })).status).toBe(404);
  });

  it('checks the numbers and who is asking', async () => {
    const pepper = await newIngredient();
    const bad = async (body) => (await createRecord(s.branchB, body)).status;
    expect(await bad({ ingredient_id: pepper })).toBe(400); // no reorder level
    expect(await bad({ ingredient_id: pepper, reorder_threshold: -1 })).toBe(400);
    expect(await bad({ ingredient_id: pepper, reorder_threshold: 'lots' })).toBe(400);
    expect(await bad({ ingredient_id: pepper, reorder_threshold: 1, quantity_on_hand: -5 })).toBe(400);
    expect(await bad({ reorder_threshold: 1 })).toBe(400);
    expect(await bad({ ingredient_id: 'abc', reorder_threshold: 1 })).toBe(400);
    expect((await createRecord(s.branchB, { ingredient_id: pepper, reorder_threshold: 1 }, A())).status).toBe(403);
    expect((await api().post(`/api/branches/${s.branchB}/inventory`).send({})).status).toBe(401);
    expect(await count('inventory', 'ingredient_id = $1', [pepper])).toBe(0);
  });
});

describe('changing the reorder level', () => {
  it('changes only the reorder level, never the quantity', async () => {
    const res = await put(OWNER(), `/api/inventory/${s.inv.chickenA}`, { reorder_threshold: 6, quantity_on_hand: 999 });
    expect(res.status).toBe(200);
    expect(Number(res.body.entry.reorder_threshold)).toBe(6);
    expect(await stockOf(s.inv.chickenA)).toBe(5);
    expect(await ledgerMismatches()).toEqual([]);
    // 5 kg is now at or below the new level of 6, so the alert appears
    const low = await get(OWNER(), `/api/branches/${s.branchA}/inventory/low-stock`);
    expect(low.body.map((r) => r.ingredient_name)).toContain('Chicken Thigh');
  });

  it('allows zero, and refuses nonsense', async () => {
    const url = `/api/inventory/${s.inv.chickenA}`;
    expect((await put(OWNER(), url, { reorder_threshold: 0 })).status).toBe(200);
    expect((await put(OWNER(), url, { reorder_threshold: -1 })).status).toBe(400);
    expect((await put(OWNER(), url, { reorder_threshold: 'abc' })).status).toBe(400);
    expect((await put(OWNER(), url, {})).status).toBe(400);
  });

  it('checks the record and who is asking', async () => {
    expect((await put(OWNER(), '/api/inventory/99999', { reorder_threshold: 1 })).status).toBe(404);
    expect((await put(A(), `/api/inventory/${s.inv.chickenA}`, { reorder_threshold: 1 })).status).toBe(403);
    expect((await api().put(`/api/inventory/${s.inv.chickenA}`).send({ reorder_threshold: 1 })).status).toBe(401);
  });
});

describe('deliveries, spoilage and counts', () => {
  it('a delivery adds stock and writes a ledger row with who did it', async () => {
    const res = await move(s.inv.chickenA, { type: 'restock', quantity: 2.5 });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ quantity_on_hand: 7.5, unit: 'kg', ingredient_name: 'Chicken Thigh' });
    expect(res.body.movement).toMatchObject({ movement_type: 'restock', reason: null, performed_by: s.users.owner });
    expect(Number(res.body.movement.quantity_delta)).toBe(2.5);
    expect(Number(res.body.movement.quantity_after)).toBe(7.5);
    expect(await stockOf(s.inv.chickenA)).toBe(7.5);
    expect(await ledgerMismatches()).toEqual([]);
  });

  it('keeps a supplier note, trimmed', async () => {
    const res = await move(s.inv.chickenA, { type: 'restock', quantity: 1, reason: '  Supplier delivery ' });
    expect(res.body.movement.reason).toBe('Supplier delivery');
  });

  it('converts units of the same kind: kilograms into grams, millilitres into litres', async () => {
    const salt = await move(s.inv.saltA, { type: 'restock', quantity: 2, unit: 'kg' }); // salt is kept in grams
    expect(salt.status).toBe(201);
    expect(salt.body.quantity_on_hand).toBe(3000);
    expect(Number(salt.body.movement.quantity_delta)).toBe(2000);

    const soy = await move(s.inv.soyA, { type: 'restock', quantity: 500, unit: 'mL' }); // soy is kept in litres
    expect(soy.body.quantity_on_hand).toBe(2.5);

    const spoiled = await move(s.inv.chickenA, { type: 'spoilage', quantity: 500, unit: 'g', reason: 'Dropped tray' });
    expect(spoiled.body.quantity_on_hand).toBe(4.5);
  });

  it('refuses units that cannot be converted, and units that are not on the list', async () => {
    const wrongKind = await move(s.inv.chickenA, { type: 'restock', quantity: 1, unit: 'L' });
    expect(wrongKind.status).toBe(400);
    expect(msg(wrongKind)).toMatch(/Can't convert/);
    expect((await move(s.inv.chickenA, { type: 'restock', quantity: 1, unit: 'lb' })).status).toBe(400);
    expect(await stockOf(s.inv.chickenA)).toBe(5);
  });

  it('spoilage removes stock, and needs a reason', async () => {
    const url = s.inv.chickenA;
    expect((await move(url, { type: 'spoilage', quantity: 1 })).status).toBe(400);
    expect((await move(url, { type: 'spoilage', quantity: 1, reason: 'ab' })).status).toBe(400);
    const ok = await move(url, { type: 'spoilage', quantity: 1, reason: '  Expired  ' });
    expect(ok.status).toBe(201);
    expect(ok.body.movement.reason).toBe('Expired');
    expect(Number(ok.body.movement.quantity_delta)).toBe(-1);
    expect(await stockOf(url)).toBe(4);
  });

  it('spoilage can use up all the stock, but never more', async () => {
    const tooMuch = await move(s.inv.chickenA, { type: 'spoilage', quantity: 6, reason: 'Spoiled' });
    expect(tooMuch.status).toBe(400);
    expect(msg(tooMuch)).toMatch(/Only 5 kg on hand/);
    expect(await stockOf(s.inv.chickenA)).toBe(5);
    expect(await movementsOf(s.inv.chickenA)).toHaveLength(1); // nothing was logged

    expect((await move(s.inv.chickenA, { type: 'spoilage', quantity: 5, reason: 'All spoiled' })).status).toBe(201);
    expect(await stockOf(s.inv.chickenA)).toBe(0);
    expect(await ledgerMismatches()).toEqual([]);
  });

  it('a count sets the total to what was counted and records the difference', async () => {
    const down = await move(s.inv.chickenA, { type: 'adjustment', quantity: 4.2, reason: 'Weekly count' });
    expect(down.status).toBe(201);
    expect(Number(down.body.movement.quantity_delta)).toBeCloseTo(-0.8, 3);
    expect(await stockOf(s.inv.chickenA)).toBe(4.2);

    const up = await move(s.inv.chickenA, { type: 'adjustment', quantity: 7, reason: 'Found a box' });
    expect(Number(up.body.movement.quantity_delta)).toBeCloseTo(2.8, 3);
    expect(await stockOf(s.inv.chickenA)).toBe(7);

    expect((await move(s.inv.chickenA, { type: 'adjustment', quantity: 0, reason: 'Ran out' })).status).toBe(201); // zero is a valid count
    expect(await stockOf(s.inv.chickenA)).toBe(0);
    expect((await move(s.inv.chickenA, { type: 'adjustment', quantity: 3 })).status).toBe(400); // a reason is required
    expect(await ledgerMismatches()).toEqual([]);
  });

  it('refuses quantities that make no sense', async () => {
    const id = s.inv.chickenA;
    const zero = await move(id, { type: 'restock', quantity: 0 });
    expect(zero.status).toBe(400);
    expect(msg(zero)).toMatch(/greater than zero/);
    expect((await move(id, { type: 'spoilage', quantity: 0, reason: 'Nothing' })).status).toBe(400);
    expect((await move(id, { type: 'restock', quantity: -1 })).status).toBe(400);
    expect((await move(id, { type: 'restock', quantity: 'abc' })).status).toBe(400);
    expect((await move(id, { type: 'restock', quantity: 1_000_001 })).status).toBe(400);
    expect(await stockOf(id)).toBe(5);
  });

  it('only accepts delivery, spoilage and count (a sale cannot be faked)', async () => {
    for (const type of ['sale', 'void', 'transfer_in', 'opening', '']) {
      expect((await move(s.inv.chickenA, { type, quantity: 1, reason: 'Trying' })).status).toBe(400);
    }
    expect(await count('inventory_movements', `movement_type = 'sale'`)).toBe(0);
  });

  it('checks the record and who is asking', async () => {
    expect((await move(99999, { type: 'restock', quantity: 1 })).status).toBe(404);
    expect((await move('abc', { type: 'restock', quantity: 1 })).status).toBe(400);
    expect((await move(s.inv.chickenA, { type: 'restock', quantity: 1 }, A())).status).toBe(403);
    expect((await api().post(`/api/inventory/${s.inv.chickenA}/movements`).send({})).status).toBe(401);
  });

  it('keeps exact quantities after many small deliveries (no rounding drift)', async () => {
    for (let i = 0; i < 10; i += 1) await move(s.inv.chickenA, { type: 'restock', quantity: 0.1 });
    expect(await stockOf(s.inv.chickenA)).toBe(6);
    expect(await ledgerMismatches()).toEqual([]);
  });

  it('every ledger row continues from the one before it', async () => {
    await move(s.inv.chickenA, { type: 'restock', quantity: 3 });
    await move(s.inv.chickenA, { type: 'spoilage', quantity: 1.5, reason: 'Spilled' });
    await orderAdobo(2);
    await move(s.inv.chickenA, { type: 'adjustment', quantity: 6, reason: 'Count' });
    const ledger = await movementsOf(s.inv.chickenA);
    let running = 0;
    for (const m of ledger) {
      running = Math.round((running + Number(m.quantity_delta)) * 1000) / 1000;
      expect(Number(m.quantity_after)).toBe(running);
    }
    expect(running).toBe(await stockOf(s.inv.chickenA));
  });

  it('lets only one of two simultaneous removals take the same stock', async () => {
    const remove = () => move(s.inv.chickenA, { type: 'spoilage', quantity: 3, reason: 'Dropped' });
    const results = await Promise.all([remove(), remove()]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 400]);
    expect(await stockOf(s.inv.chickenA)).toBe(2);
    expect(await ledgerMismatches()).toEqual([]);
  });
});

describe('stock history', () => {
  it('lists the newest change first, with numbers and who did it', async () => {
    await move(s.inv.chickenA, { type: 'restock', quantity: 1 });
    await move(s.inv.chickenA, { type: 'spoilage', quantity: 0.5, reason: 'Spilled' });
    await move(s.inv.chickenA, { type: 'adjustment', quantity: 4, reason: 'Count' });

    const res = await history(s.inv.chickenA);
    expect(res.status).toBe(200);
    expect(res.body.rows.map((r) => r.movement_type)).toEqual(['adjustment', 'spoilage', 'restock', 'opening']);
    expect(res.body.rows[0]).toMatchObject({ reason: 'Count', performed_by_name: 'Olivia Owner', quantity_after: 4 });
    expect(typeof res.body.rows[0].quantity_delta).toBe('number');
    expect(res.body).toMatchObject({ total: 4, page: 1, page_size: 25, page_count: 1 });
  });

  it('shows a sale with the order it came from', async () => {
    const order = await orderAdobo(2);
    const res = await history(s.inv.chickenA);
    expect(res.body.rows[0]).toMatchObject({
      movement_type: 'sale', reference_type: 'transaction', reference_id: order.body.order.transaction_id,
      quantity_delta: -0.5, performed_by_name: 'Ana Cashier',
    });
  });

  it('pages through long histories', async () => {
    for (let i = 0; i < 4; i += 1) await move(s.inv.chickenA, { type: 'restock', quantity: 1 }); // plus the opening row = 5
    const first = await history(s.inv.chickenA, '?pageSize=2');
    expect(first.body).toMatchObject({ total: 5, page: 1, page_size: 2, page_count: 3 });
    expect(first.body.rows).toHaveLength(2);
    const last = await history(s.inv.chickenA, '?pageSize=2&page=3');
    expect(last.body.rows).toHaveLength(1);
    expect(last.body.rows[0].movement_type).toBe('opening'); // the oldest row is last
  });

  it('refuses page sizes and pages out of range', async () => {
    for (const qs of ['?pageSize=0', '?pageSize=101', '?page=0', '?page=abc', '?pageSize=abc']) {
      expect((await history(s.inv.chickenA, qs)).status).toBe(400);
    }
  });

  it('checks the record and who is asking', async () => {
    expect((await history(99999)).status).toBe(404);
    expect((await get(A(), `/api/inventory/${s.inv.chickenA}/movements`)).status).toBe(403);
    expect((await api().get(`/api/inventory/${s.inv.chickenA}/movements`)).status).toBe(401);
  });
});

describe('deleting a stock record', () => {
  it('deletes a record that has only its opening row, together with that row', async () => {
    const res = await del(OWNER(), `/api/inventory/${s.inv.soyB}`);
    expect(res.status).toBe(200);
    expect(await count('inventory', 'inventory_id = $1', [s.inv.soyB])).toBe(0);
    expect(await count('inventory_movements', 'inventory_id = $1', [s.inv.soyB])).toBe(0);
    expect(await ledgerMismatches()).toEqual([]);
  });

  it('then lets the ingredient be added to that branch again', async () => {
    await del(OWNER(), `/api/inventory/${s.inv.soyB}`);
    const res = await createRecord(s.branchB, { ingredient_id: s.ingredients.soy, quantity_on_hand: 3, reorder_threshold: 1 });
    expect(res.status).toBe(201);
  });

  it('refuses to delete a record that has sales or stock changes', async () => {
    await orderAdobo(1);
    const sold = await del(OWNER(), `/api/inventory/${s.inv.chickenA}`);
    expect(sold.status).toBe(409);
    expect(msg(sold)).toMatch(/has history/);

    await move(s.inv.saltA, { type: 'restock', quantity: 100 });
    const restocked = await del(OWNER(), `/api/inventory/${s.inv.saltA}`);
    expect(restocked.status).toBe(409);
    expect(msg(restocked)).toMatch(/Set the count to 0/);

    expect(await count('inventory', 'inventory_id IN ($1, $2)', [s.inv.chickenA, s.inv.saltA])).toBe(2);
  });

  it('checks the record and who is asking', async () => {
    expect((await del(OWNER(), '/api/inventory/99999')).status).toBe(404);
    expect((await del(A(), `/api/inventory/${s.inv.soyB}`)).status).toBe(403);
    expect((await api().delete(`/api/inventory/${s.inv.soyB}`)).status).toBe(401);
  });
});

// These fail today. Each passes after the fixes described with this file:
// several ids have no limit or no check, and several quantities have no upper limit, so a huge or non-numeric
// value reaches the database and comes back as a 500 error (or the history total shows 0 on a page past the end).
describe('known gaps: each fails until the limits are added', () => {
  it.fails('answers 400 for a branch id that is not a number', async () => {
    expect((await get(OWNER(), '/api/branches/abc/inventory')).status).toBe(400);
    expect((await get(OWNER(), '/api/branches/abc/inventory/low-stock')).status).toBe(400);
    expect((await createRecord('abc', { ingredient_id: s.ingredients.salt, reorder_threshold: 1 })).status).toBe(400);
  });

  it.fails('answers 400 for ids too large for the database', async () => {
    expect((await createRecord(s.branchB, { ingredient_id: 3_000_000_000, reorder_threshold: 1 })).status).toBe(400);
    expect((await put(OWNER(), '/api/inventory/3000000000', { reorder_threshold: 1 })).status).toBe(400);
    expect((await put(OWNER(), '/api/inventory/abc', { reorder_threshold: 1 })).status).toBe(400);
    expect((await del(OWNER(), '/api/inventory/3000000000')).status).toBe(400);
    expect((await del(OWNER(), '/api/inventory/abc')).status).toBe(400);
    expect((await move(3_000_000_000, { type: 'restock', quantity: 1 })).status).toBe(400);
    expect((await history(3_000_000_000)).status).toBe(400);
  });

  it.fails('answers 400 for quantities too large for the column (maximum 9,999,999)', async () => {
    const pepper = await newIngredient();
    expect((await createRecord(s.branchB, { ingredient_id: pepper, reorder_threshold: 1e12 })).status).toBe(400);
    expect((await createRecord(s.branchB, { ingredient_id: pepper, reorder_threshold: 1, quantity_on_hand: 1e12 })).status).toBe(400);
    expect((await put(OWNER(), `/api/inventory/${s.inv.chickenA}`, { reorder_threshold: 1e12 })).status).toBe(400);

    await setStock(s.inv.chickenA, 9_999_999);
    expect((await move(s.inv.chickenA, { type: 'restock', quantity: 10 })).status).toBe(400); // would pass the column limit
    expect(await stockOf(s.inv.chickenA)).toBe(9_999_999);
  });

  it.fails('keeps the true total on a history page past the end', async () => {
    const res = await history(s.inv.chickenA, '?page=99');
    expect(res.status).toBe(200);
    expect(res.body.rows).toEqual([]);
    expect(res.body.total).toBe(1); // the opening row
  });
});
