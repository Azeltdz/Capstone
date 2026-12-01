import { describe, it, expect } from 'vitest';
import { requireSrc } from '../helpers/native.mjs';

// Pure maths only: no database, no server. Every expected number below was checked by running the real functions.
const { classifyTrend, trendMessage, computeBranchProcurement, MIN_DAYS_FOR_TREND } = requireSrc('utils/forecastEngine');
const { evaluatePace, MIN_BASELINE } = requireSrc('utils/anomaly');

describe('classifyTrend: how much history is needed', () => {
  it('needs 4 completed days before it calls a trend', () => {
    expect(MIN_DAYS_FOR_TREND).toBe(4);
    expect(classifyTrend([], 10)).toEqual({
      moving_average: 0, recent_average: null, earlier_average: null, percent_change: null, trend: 'insufficient_data',
    });
    expect(classifyTrend([1, 2, 3], 10)).toEqual({
      moving_average: 2, recent_average: null, earlier_average: null, percent_change: null, trend: 'insufficient_data',
    });
  });

  it('works with exactly 4 days (last 2 against the first 2)', () => {
    expect(classifyTrend([2, 2, 3, 3], 10)).toEqual({
      moving_average: 2.5, recent_average: 3, earlier_average: 2, percent_change: 50, trend: 'increasing',
    });
  });

  it('compares the latest 3/7 of the window with the rest, and rounds the moving average to 2 decimals', () => {
    // 7 days: last 3 against the first 4
    expect(classifyTrend([2, 2, 2, 2, 4, 4, 4], 10)).toEqual({
      moving_average: 2.86, recent_average: 4, earlier_average: 2, percent_change: 100, trend: 'increasing',
    });
    // 5 days: last 2 against the first 3
    expect(classifyTrend([1, 1, 1, 5, 5], 10)).toMatchObject({ recent_average: 5, earlier_average: 1, percent_change: 400 });
  });

  it('counts a day with no sales as zero in the moving average', () => {
    expect(classifyTrend([4, 0, 0, 4, 0, 4, 4], 10)).toMatchObject({
      moving_average: 2.29, recent_average: 2.67, earlier_average: 2, percent_change: 33.3, trend: 'increasing',
    });
  });
});

describe('classifyTrend: the +/-10% rule', () => {
  it('calls it increasing or decreasing only when the change is beyond the threshold', () => {
    expect(classifyTrend([2, 2, 2, 2, 4, 4, 4], 10).trend).toBe('increasing');
    expect(classifyTrend([4, 4, 4, 4, 2, 2, 2], 10)).toMatchObject({ percent_change: -50, trend: 'decreasing' });
    expect(classifyTrend([3, 3, 3, 3, 3, 3, 3], 10)).toMatchObject({ percent_change: 0, trend: 'stable' });
  });

  it('treats exactly +10% and exactly -10% as stable (the rule is "more than")', () => {
    expect(classifyTrend([10, 10, 10, 10, 11, 11, 11], 10)).toMatchObject({ percent_change: 10, trend: 'stable' });
    expect(classifyTrend([10, 10, 10, 10, 9, 9, 9], 10)).toMatchObject({ percent_change: -10, trend: 'stable' });
  });

  it('flips just beyond the threshold', () => {
    expect(classifyTrend([100, 100, 100, 100, 111, 111, 111], 10)).toMatchObject({ percent_change: 11, trend: 'increasing' });
    expect(classifyTrend([100, 100, 100, 100, 89, 89, 89], 10)).toMatchObject({ percent_change: -11, trend: 'decreasing' });
  });

  it('uses the threshold it is given (the Settings value)', () => {
    const week = [2, 2, 2, 2, 3, 3, 3]; // +50%
    expect(classifyTrend(week, 40).trend).toBe('increasing');
    expect(classifyTrend(week, 60).trend).toBe('stable');
  });

  it('handles an earlier period with no sales at all', () => {
    expect(classifyTrend([0, 0, 0, 0, 0, 5, 5], 10)).toMatchObject({ earlier_average: 0, percent_change: 100, trend: 'increasing' });
    expect(classifyTrend([0, 0, 0, 0, 0, 0, 0], 10)).toMatchObject({ percent_change: 0, trend: 'stable' });
  });
});

describe('trendMessage', () => {
  it('says the right thing for each trend', () => {
    expect(trendMessage({ trend: 'increasing', percent_change: 50 })).toBe(
      'Demand is up 50% compared with earlier in the period. Check ingredient stock.'
    );
    expect(trendMessage({ trend: 'decreasing', percent_change: -50 })).toBe(
      'Demand is down 50% compared with earlier in the period. Consider smaller ingredient orders.'
    );
    expect(trendMessage({ trend: 'stable', percent_change: 0 })).toBe('Demand is steady. Keep current stock levels.');
    expect(trendMessage({ trend: 'insufficient_data', percent_change: null })).toBe(
      'Not enough sales history yet. A trend needs at least 4 days.'
    );
  });
});

describe('computeBranchProcurement: demand x (lead time + safety stock) - stock', () => {
  const stock = (name, unit, qty) => ({ ingredient_name: name, unit, quantity_on_hand: qty });
  const bom = (item_id, ingredient_id, quantity_per_unit) => ({ item_id, ingredient_id, quantity_per_unit });

  it('gives the workflow example: 12.0 kg, urgent', () => {
    // 24 plates a day x 0.25 kg = 6 kg a day. Lead 2 + safety 1 = 3 days. 6 x 3 - 6 on hand = 12.
    const rows = computeBranchProcurement({
      itemAverages: new Map([[1, 24]]),
      bomRows: [bom(1, 10, '0.250')],
      stockByIngredient: new Map([[10, stock('Chicken Thigh', 'kg', '6.000')]]),
      leadTimeDays: 2, safetyStockDays: 1,
    });
    expect(rows).toEqual([{
      ingredient_id: 10, ingredient_name: 'Chicken Thigh', unit: 'kg', on_hand: 6, daily_demand: 6, horizon_days: 3,
      reorder_qty: 12, days_of_cover: 1, urgent: true, contributors: [{ item_id: 1, per_day: 6 }],
    }]);
  });

  it('only lists ingredients that need buying', () => {
    const run = (onHand) => computeBranchProcurement({
      itemAverages: new Map([[1, 24]]),
      bomRows: [bom(1, 10, '0.250')],
      stockByIngredient: new Map([[10, stock('Chicken Thigh', 'kg', onHand)]]),
      leadTimeDays: 2, safetyStockDays: 1,
    });
    expect(run('18.000')).toEqual([]); // exactly the 3 days of demand: nothing to buy
    expect(run('30.000')).toEqual([]);
    expect(run('17.000')).toHaveLength(1);
  });

  it('is urgent only when the days of cover are fewer than the supplier lead time', () => {
    const run = (onHand) => computeBranchProcurement({
      itemAverages: new Map([[1, 24]]),
      bomRows: [bom(1, 10, '0.250')],
      stockByIngredient: new Map([[10, stock('Chicken Thigh', 'kg', onHand)]]),
      leadTimeDays: 2, safetyStockDays: 1,
    })[0];
    expect(run('12.000')).toMatchObject({ days_of_cover: 2, reorder_qty: 6, urgent: false }); // 2 is not fewer than 2
    expect(run('11.000')).toMatchObject({ urgent: true });
  });

  it('follows the lead time and safety stock it is given', () => {
    const [row] = computeBranchProcurement({
      itemAverages: new Map([[1, 4]]),
      bomRows: [bom(1, 10, '0.250')],
      stockByIngredient: new Map([[10, stock('Chicken Thigh', 'kg', '1.000')]]),
      leadTimeDays: 5, safetyStockDays: 2,
    });
    expect(row).toMatchObject({ horizon_days: 7, daily_demand: 1, reorder_qty: 6, days_of_cover: 1, urgent: true });
  });

  it('adds up several dishes that use the same ingredient, biggest user first', () => {
    const [row] = computeBranchProcurement({
      itemAverages: new Map([[1, 10], [2, 2]]),
      bomRows: [bom(2, 10, '0.5'), bom(1, 10, '0.2')], // item 1 uses 2 kg a day, item 2 uses 1 kg a day
      stockByIngredient: new Map([[10, stock('Rice', 'kg', '0')]]),
      leadTimeDays: 2, safetyStockDays: 1,
    });
    expect(row).toMatchObject({ daily_demand: 3, reorder_qty: 9, days_of_cover: 0, urgent: true });
    expect(row.contributors).toEqual([{ item_id: 1, per_day: 2 }, { item_id: 2, per_day: 1 }]);
  });

  it('skips an ingredient the branch does not stock, and a dish with no demand', () => {
    const rows = computeBranchProcurement({
      itemAverages: new Map([[1, 24], [2, 0]]),
      bomRows: [bom(1, 10, '0.250'), bom(2, 11, '1'), bom(3, 12, '1')],
      stockByIngredient: new Map([[11, stock('Salt', 'g', '0')]]), // 10 is not stocked here; 11 has no demand; 12 has no average
      leadTimeDays: 2, safetyStockDays: 1,
    });
    expect(rows).toEqual([]);
  });

  it('puts urgent ingredients first, then the lowest cover', () => {
    const rows = computeBranchProcurement({
      itemAverages: new Map([[1, 10]]),
      bomRows: [bom(1, 10, '1'), bom(1, 11, '1'), bom(1, 12, '1')], // each 10 a day
      stockByIngredient: new Map([
        [10, stock('A', 'kg', '25')], // cover 2.5, not urgent
        [11, stock('B', 'kg', '5')],  // cover 0.5, urgent
        [12, stock('C', 'kg', '15')], // cover 1.5, urgent
      ]),
      leadTimeDays: 2, safetyStockDays: 1,
    });
    expect(rows.map((r) => r.ingredient_name)).toEqual(['B', 'C', 'A']);
  });
});

describe('evaluatePace: orders so far today against the usual', () => {
  it('flags a branch that is 20% or more below its usual pace', () => {
    expect(evaluatePace({ today_count: 2, baseline_avg: 4 }, 20)).toEqual({ flagged: true, percentBelow: 50, baseline: 4 });
    expect(evaluatePace({ today_count: 3, baseline_avg: 4 }, 20)).toEqual({ flagged: true, percentBelow: 25, baseline: 4 });
  });

  it('flags at exactly the threshold, not only beyond it', () => {
    expect(evaluatePace({ today_count: 4, baseline_avg: 5 }, 20)).toEqual({ flagged: true, percentBelow: 20, baseline: 5 });
  });

  it('does not flag a branch that is on or above its pace, and never reports a negative percent', () => {
    expect(evaluatePace({ today_count: 4, baseline_avg: 4 }, 20)).toMatchObject({ flagged: false, percentBelow: 0 });
    expect(evaluatePace({ today_count: 9, baseline_avg: 4 }, 20)).toEqual({ flagged: false, percentBelow: 0, baseline: 4 });
  });

  it('uses the threshold it is given (the Settings value)', () => {
    expect(evaluatePace({ today_count: 2, baseline_avg: 4 }, 60)).toMatchObject({ flagged: false, percentBelow: 50 });
  });

  it('never flags without enough history (usual pace below 3 orders)', () => {
    expect(MIN_BASELINE).toBe(3);
    expect(evaluatePace({ today_count: 0, baseline_avg: 2.9 }, 20)).toEqual({ flagged: false, percentBelow: 0, baseline: 2.9 });
    expect(evaluatePace({ today_count: 0, baseline_avg: 3 }, 20).flagged).toBe(true); // 3 is enough
  });

  it('accepts the numeric strings the database returns', () => {
    expect(evaluatePace({ today_count: '1', baseline_avg: '3.000' }, 20)).toEqual({ flagged: true, percentBelow: 66.7, baseline: 3 });
  });
});