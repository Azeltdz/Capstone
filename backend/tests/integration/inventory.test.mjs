import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { api, auth, pool, resetDatabase, seed, stockOf, ledgerMismatches, rows } from '../helpers/db.mjs';

let s;
beforeEach(async () => {
  await resetDatabase();
  s = await seed();
});
afterAll(() => pool.end());

const move = (token, id, body) => api().post(`/api/inventory/${id}/movements`).set(auth(token)).send(body);
const history = (token, id, query = '') => api().get(`/api/inventory/${id}/movements${query}`).set(auth(token));

describe('recording a stock change', () => {
  it("adds a delivery, converting kilograms to the ingredient's own unit (grams)", async () => {
    const res = await move(s.tokens.owner, s.inv.saltA, { type: 'restock', quantity: 2, unit: 'kg', reason: 'Supplier invoice 123' });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ unit: 'g', quantity_on_hand: 3000, ingredient_name: 'Salt' });
    expect(res.body.movement).toMatchObject({ movement_type: 'restock', reason: 'Supplier invoice 123', performed_by: s.users.owner });
    expect(Number(res.body.movement.quantity_delta)).toBe(2000);
    expect(await stockOf(s.inv.saltA)).toBe(3000);
    expect(await ledgerMismatches()).toEqual([]);
  });

  it("uses the ingredient's own unit when none is given", async () => {
    const res = await move(s.tokens.owner, s.inv.chickenA, { type: 'restock', quantity: 3 });
    expect(res.body.quantity_on_hand).toBe(8);
  });

  it('refuses units that cannot be converted', async () => {
    const res = await move(s.tokens.owner, s.inv.saltA, { type: 'restock', quantity: 1, unit: 'L' });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/Can't convert L to g/);
    expect((await move(s.tokens.owner, s.inv.saltA, { type: 'restock', quantity: 1, unit: 'furlong' })).status).toBe(400);
    expect(await stockOf(s.inv.saltA)).toBe(1000);
  });

  it('removes spoiled stock, but only with a reason and never below zero', async () => {
    expect((await move(s.tokens.owner, s.inv.chickenA, { type: 'spoilage', quantity: 1 })).status).toBe(400); // no reason
    expect((await move(s.tokens.owner, s.inv.chickenA, { type: 'spoilage', quantity: 1, reason: 'ab' })).status).toBe(400); // too short

    const ok = await move(s.tokens.owner, s.inv.chickenA, { type: 'spoilage', quantity: 1, reason: 'Freezer failure' });
    expect(ok.status).toBe(201);
    expect(ok.body.quantity_on_hand).toBe(4);
    expect(Number(ok.body.movement.quantity_delta)).toBe(-1);

    const tooMuch = await move(s.tokens.owner, s.inv.chickenA, { type: 'spoilage', quantity: 4.5, reason: 'Dropped the lot' });
    expect(tooMuch.status).toBe(400);
    expect(tooMuch.body.message).toMatch(/Only 4 kg on hand/);
    expect(await stockOf(s.inv.chickenA)).toBe(4);
    expect(await ledgerMismatches()).toEqual([]);
  });

  it('sets the total from a stock count and records the difference', async () => {
    const up = await move(s.tokens.owner, s.inv.chickenA, { type: 'adjustment', quantity: 7, reason: 'Counted at closing' });
    expect(up.body.quantity_on_hand).toBe(7);
    expect(Number(up.body.movement.quantity_delta)).toBe(2);

    const down = await move(s.tokens.owner, s.inv.chickenA, { type: 'adjustment', quantity: 0, reason: 'Counted: none left' });
    expect(down.status).toBe(201);
    expect(Number(down.body.movement.quantity_delta)).toBe(-7);
    expect(await ledgerMismatches()).toEqual([]);

    expect((await move(s.tokens.owner, s.inv.chickenA, { type: 'adjustment', quantity: 3 })).status).toBe(400); // reason required
  });

  it('will not add or remove nothing', async () => {
    expect((await move(s.tokens.owner, s.inv.chickenA, { type: 'restock', quantity: 0 })).status).toBe(400);
    expect((await move(s.tokens.owner, s.inv.chickenA, { type: 'restock', quantity: -2 })).status).toBe(400);
    // 0.4 g is below the smallest amount stock can record (0.001 kg)
    expect((await move(s.tokens.owner, s.inv.chickenA, { type: 'restock', quantity: 0.4, unit: 'g' })).status).toBe(400);
    expect(await stockOf(s.inv.chickenA)).toBe(5);
  });

  it('validates the request and the record', async () => {
    expect((await move(s.tokens.owner, s.inv.chickenA, { type: 'steal', quantity: 1 })).status).toBe(400);
    expect((await move(s.tokens.owner, s.inv.chickenA, { type: 'restock' })).status).toBe(400);
    expect((await move(s.tokens.owner, s.inv.chickenA, { type: 'restock', quantity: 'lots' })).status).toBe(400);
    expect((await move(s.tokens.owner, s.inv.chickenA, { type: 'restock', quantity: 2_000_000 })).status).toBe(400);
    expect((await move(s.tokens.owner, 99999, { type: 'restock', quantity: 1 })).status).toBe(404);
    expect((await move(s.tokens.owner, 'abc', { type: 'restock', quantity: 1 })).status).toBe(400);
  });

  it('is for owners only', async () => {
    expect((await move(s.tokens.cashierA, s.inv.chickenA, { type: 'restock', quantity: 1 })).status).toBe(403);
    expect((await move(s.tokens.cashierA, s.inv.chickenB, { type: 'restock', quantity: 1 })).status).toBe(403);
    expect((await history(s.tokens.cashierA, s.inv.chickenA)).status).toBe(403);
    expect((await api().post(`/api/inventory/${s.inv.chickenA}/movements`).send({ type: 'restock', quantity: 1 })).status).toBe(401);
    expect(await stockOf(s.inv.chickenA)).toBe(5);
  });

  it('never loses a change when two are recorded at once', async () => {
    const results = await Promise.all(
      Array.from({ length: 6 }, () => move(s.tokens.owner, s.inv.chickenA, { type: 'restock', quantity: 1 }))
    );
    expect(results.every((r) => r.status === 201)).toBe(true);
    expect(await stockOf(s.inv.chickenA)).toBe(11);
    expect(await ledgerMismatches()).toEqual([]);
  });
});

describe('stock history', () => {
  it('lists the newest change first, with who made it', async () => {
    await move(s.tokens.owner, s.inv.chickenA, { type: 'restock', quantity: 1, reason: 'Delivery' });
    await move(s.tokens.owner, s.inv.chickenA, { type: 'spoilage', quantity: 0.5, reason: 'Spoiled' });

    const res = await history(s.tokens.owner, s.inv.chickenA);
    expect(res.status).toBe(200);
    expect(res.body.rows.map((m) => m.movement_type)).toEqual(['spoilage', 'restock', 'opening']);
    expect(res.body.rows[0]).toMatchObject({ quantity_delta: -0.5, quantity_after: 5.5, performed_by_name: 'Olivia Owner' });
    expect(res.body.total).toBe(3);
  });

  it('records sales too, linked to the order, and pages through long histories', async () => {
    for (let i = 0; i < 4; i++) {
      await api().post('/api/orders').set(auth(s.tokens.cashierA)).send({
        order_type: 'take-out', payment_method: 'cash', items: [{ item_id: s.items.adobo, quantity: 1 }],
      });
    }
    const first = await history(s.tokens.owner, s.inv.chickenA, '?page=1&pageSize=2');
    expect(first.body).toMatchObject({ total: 5, page: 1, page_size: 2, page_count: 3 });
    expect(first.body.rows).toHaveLength(2);
    expect(first.body.rows[0]).toMatchObject({ movement_type: 'sale', reference_type: 'transaction' });

    const last = await history(s.tokens.owner, s.inv.chickenA, '?page=3&pageSize=2');
    expect(last.body.rows.map((m) => m.movement_type)).toEqual(['opening']);

    expect((await history(s.tokens.owner, s.inv.chickenA, '?pageSize=1000')).status).toBe(400);
    expect((await history(s.tokens.owner, 99999)).status).toBe(404);
  });

  it('adds up: live stock always equals the sum of the ledger', async () => {
    await move(s.tokens.owner, s.inv.chickenA, { type: 'restock', quantity: 2 });
    await api().post('/api/orders').set(auth(s.tokens.cashierA)).send({
      order_type: 'take-out', payment_method: 'cash', items: [{ item_id: s.items.adobo, quantity: 3 }],
    });
    await move(s.tokens.owner, s.inv.chickenA, { type: 'adjustment', quantity: 5, reason: 'Counted' });
    expect(await ledgerMismatches()).toEqual([]);
    const [{ total }] = await rows(`SELECT SUM(quantity_delta)::float AS total FROM inventory_movements WHERE inventory_id = $1`, [s.inv.chickenA]);
    expect(total).toBe(await stockOf(s.inv.chickenA));
  });
});
