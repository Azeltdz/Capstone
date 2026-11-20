import { describe, it, expect } from 'vitest';
import { requireSrc } from '../helpers/native.mjs';

const { computeAllocation, incomingTransfers, netOrder } = requireSrc('utils/transfers');

// Two branches. Chicken Adobo (item 10) uses 0.25 kg of chicken (ingredient 100) per serving.
const branches = [{ branch_id: 1, branch_name: 'Poblacion' }, { branch_id: 2, branch_name: 'San Roque' }];
const bomRows = [{ item_id: 10, ingredient_id: 100, quantity_per_unit: '0.25' }];
const servings = (poblacion, sanRoque) =>
  new Map([[1, new Map([[10, poblacion]])], [2, new Map([[10, sanRoque]])]]);
const stock = (poblacion, sanRoque) => [
  { branch_id: 1, ingredient_id: 100, ingredient_name: 'Chicken', unit: 'kg', quantity_on_hand: poblacion },
  { branch_id: 2, ingredient_id: 100, ingredient_name: 'Chicken', unit: 'kg', quantity_on_hand: sanRoque },
];
// servings per day at each branch, kilograms on hand at each branch, days of cover wanted (default 3)
const run = (sv, st, horizonDays = 3) =>
  computeAllocation({ branches, branchItemAverages: servings(...sv), bomRows, stockRows: stock(...st), horizonDays });
const usageOf = (result, branchId) => result.usage.find((u) => u.branch_id === branchId);

describe('suggesting a transfer between branches', () => {
  it('moves the shortfall from a branch with plenty to a branch that is running low', () => {
    // Poblacion: 20 servings a day = 5 kg a day, needs 15 kg for 3 days, has 9 (low).
    // San Roque: 10 servings a day = 2.5 kg a day, needs 7.5 kg, has 30 (surplus).
    const r = run([20, 10], ['9', '30']);
    expect(r.transfers).toHaveLength(1);
    expect(r.transfers[0]).toMatchObject({
      ingredient_id: 100, ingredient_name: 'Chicken', unit: 'kg',
      from_branch_id: 2, from_branch_name: 'San Roque', to_branch_id: 1, to_branch_name: 'Poblacion',
      quantity: 6, from_days_of_cover: 12, to_days_of_cover: 1.8,
    });
    expect(r.transfers[0].reason).toMatch(/Poblacion has about 1.8 days of cover/);
    expect(r.transfers[0].reason).toMatch(/still keeps 3 days of its own demand/);
  });

  it('labels each branch: low, surplus, with days of cover, and nothing left to order after a full transfer', () => {
    const r = run([20, 10], ['9', '30']);
    expect(usageOf(r, 1)).toMatchObject({ status: 'low', on_hand: 9, daily_usage: 5, days_of_cover: 1.8, still_to_order: 0 });
    expect(usageOf(r, 2)).toMatchObject({ status: 'surplus', on_hand: 30, daily_usage: 2.5, days_of_cover: 12, still_to_order: 0 });
  });

  it('gives only what the receiver is short, not everything the donor could spare', () => {
    const r = run([20, 10], ['9', '18']); // San Roque needs 7.5 and has 18, so 10.5 is spare, but Poblacion is only 6 short
    expect(r.transfers.map((t) => [t.from_branch_id, t.to_branch_id, t.quantity])).toEqual([[2, 1, 6]]);
    expect(usageOf(r, 2)).toMatchObject({ status: 'surplus', days_of_cover: 7.2, still_to_order: 0 });
  });

  it('never takes a donor below its own demand: the rest has to be ordered from the supplier', () => {
    // Poblacion needs 15, has 2 (short 13). San Roque needs 7.5, has 10, so only 2.5 is spare.
    const r = run([20, 10], ['2', '10']);
    expect(r.transfers.map((t) => t.quantity)).toEqual([2.5]);
    expect(usageOf(r, 1)).toMatchObject({ status: 'low', days_of_cover: 0.4, still_to_order: 10.5 });
    expect(usageOf(r, 2)).toMatchObject({ status: 'ok', days_of_cover: 4, still_to_order: 0 });
  });

  it('suggests nothing when both branches are short, and each must order its own shortfall', () => {
    const r = run([20, 10], ['9', '5']);
    expect(r.transfers).toEqual([]);
    expect(usageOf(r, 1)).toMatchObject({ status: 'low', still_to_order: 6 });
    expect(usageOf(r, 2)).toMatchObject({ status: 'low', still_to_order: 2.5 });
  });

  it('ignores a transfer smaller than half a day of the receiver\'s use', () => {
    // Poblacion is 1 kg short, but half a day of its use is 2.5 kg, so a 1 kg trip is not worth it.
    const r = run([20, 10], ['14', '40']);
    expect(r.transfers).toEqual([]);
    expect(usageOf(r, 1)).toMatchObject({ status: 'low', still_to_order: 1 });
  });

  it('rounds the quantity down to the centavo, and ignores a leftover of less than half a gram', () => {
    const r = run([20, 10], ['8.337', '40']); // short 6.663
    expect(r.transfers.map((t) => t.quantity)).toEqual([6.66]);
    expect(usageOf(r, 1).still_to_order).toBe(0);
  });

  it('can take stock that a branch has but does not use', () => {
    // San Roque sells none of this dish, so its 12 kg is idle.
    const r = computeAllocation({
      branches, branchItemAverages: new Map([[1, new Map([[10, 20]])]]), bomRows, stockRows: stock('9', '12'), horizonDays: 3,
    });
    expect(usageOf(r, 2)).toMatchObject({ status: 'idle', days_of_cover: null, daily_usage: 0 });
    expect(r.transfers).toHaveLength(1);
    expect(r.transfers[0]).toMatchObject({ from_branch_id: 2, to_branch_id: 1, quantity: 6, from_days_of_cover: null });
    expect(r.transfers[0].reason).toMatch(/stock it is not using/);
    expect(usageOf(r, 1)).toMatchObject({ status: 'low', daily_usage: 5, still_to_order: 0 });
  });

  it('with no demand anywhere there is nothing to move', () => {
    const r = computeAllocation({ branches, branchItemAverages: new Map(), bomRows, stockRows: stock('9', '0'), horizonDays: 3 });
    expect(r.transfers).toEqual([]);
    expect(r.usage.map((u) => [u.branch_id, u.status, u.days_of_cover])).toEqual([[1, 'idle', null], [2, 'ok', null]]);
  });

  it('skips stock rows of branches that are not in the list', () => {
    const rows = [...stock('9', '30'), { branch_id: 9, ingredient_id: 100, ingredient_name: 'Chicken', unit: 'kg', quantity_on_hand: '99' }];
    const r = computeAllocation({ branches, branchItemAverages: servings(20, 10), bomRows, stockRows: rows, horizonDays: 3 });
    expect(r.usage).toHaveLength(2);
  });

  it('lists the lowest-cover rows first', () => {
    const r = run([20, 10], ['9', '30']);
    expect(r.usage.map((u) => [u.branch_id, u.status])).toEqual([[1, 'low'], [2, 'surplus']]);
  });
});

describe('incomingTransfers and netOrder', () => {
  it('groups suggested transfers by receiving branch and ingredient', () => {
    const map = incomingTransfers(run([20, 10], ['9', '30']));
    expect([...map.entries()]).toEqual([['1:100', [{ from_branch_name: 'San Roque', quantity: 6 }]]]);
  });

  it('takes the transfer off the purchase order (workflow example: 12 kg to buy, 6 kg arrives)', () => {
    expect(netOrder(12, [{ quantity: 6 }])).toEqual({ transfer_qty: 6, order_qty: 6 });
  });

  it('never orders a negative amount, and orders everything when nothing is transferred', () => {
    expect(netOrder(4, [{ quantity: 6 }])).toEqual({ transfer_qty: 6, order_qty: 0 });
    expect(netOrder(5, [])).toEqual({ transfer_qty: 0, order_qty: 5 });
  });

  it('adds several transfers together and rounds to the centavo', () => {
    expect(netOrder(10, [{ quantity: 2.005 }, { quantity: 3.1 }])).toEqual({ transfer_qty: 5.11, order_qty: 4.89 });
  });
});
