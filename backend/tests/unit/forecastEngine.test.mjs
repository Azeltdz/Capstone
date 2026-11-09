import { describe, it, expect } from 'vitest';
import { requireSrc } from '../helpers/native.mjs';

const { classifyTrend, trendMessage, computeBranchProcurement } = requireSrc('utils/forecastEngine');

describe('classifyTrend', () => {
  it('shows the average but no trend when there are fewer than 4 days of data', () => {
    const r = classifyTrend([10, 20, 30], 10);
    expect(r.trend).toBe('insufficient_data');
    expect(r.moving_average).toBe(20);
    expect(r.percent_change).toBeNull();
  });

  it('handles an empty history without crashing', () => {
    const r = classifyTrend([], 10);
    expect(r.trend).toBe('insufficient_data');
    expect(r.moving_average).toBe(0);
  });

  it('classifies a rising week as increasing (last 3 days vs the 4 before)', () => {
    const r = classifyTrend([10, 10, 10, 10, 15, 15, 15], 10);
    expect(r.trend).toBe('increasing');
    expect(r.earlier_average).toBe(10);
    expect(r.recent_average).toBe(15);
    expect(r.percent_change).toBe(50);
    expect(r.moving_average).toBe(12.14);
  });

  it('classifies a falling week as decreasing', () => {
    const r = classifyTrend([20, 20, 20, 20, 10, 10, 10], 10);
    expect(r.trend).toBe('decreasing');
    expect(r.percent_change).toBe(-50);
  });

  it('treats a change exactly at the threshold as stable (only beyond it counts)', () => {
    expect(classifyTrend([10, 10, 10, 10, 11, 11, 11], 10).trend).toBe('stable');
    expect(classifyTrend([10, 10, 10, 10, 11.1, 11.1, 11.1], 10).trend).toBe('increasing');
    expect(classifyTrend([10, 10, 10, 10, 9, 9, 9], 10).trend).toBe('stable');
  });

  it('respects the owner-set threshold', () => {
    const week = [10, 10, 10, 10, 12, 12, 12]; // +20%
    expect(classifyTrend(week, 10).trend).toBe('increasing');
    expect(classifyTrend(week, 25).trend).toBe('stable');
  });

  it('copes with a zero baseline', () => {
    expect(classifyTrend([0, 0, 0, 0, 5, 5, 5], 10)).toMatchObject({ trend: 'increasing', percent_change: 100 });
    expect(classifyTrend([0, 0, 0, 0, 0, 0, 0], 10)).toMatchObject({ trend: 'stable', percent_change: 0 });
  });

  it('works for other window sizes', () => {
    expect(classifyTrend([5, 5, 5, 5], 10).trend).toBe('stable'); // 4 days is the minimum
    const fourteen = [...Array(8).fill(10), ...Array(6).fill(20)]; // last 6 days vs the 8 before
    expect(classifyTrend(fourteen, 10)).toMatchObject({ trend: 'increasing', earlier_average: 10, recent_average: 20 });
  });
});

describe('trendMessage', () => {
  it('describes each trend in plain words', () => {
    expect(trendMessage({ trend: 'increasing', percent_change: 50 })).toMatch(/up 50%/);
    expect(trendMessage({ trend: 'decreasing', percent_change: -20 })).toMatch(/down 20%/);
    expect(trendMessage({ trend: 'stable' })).toMatch(/steady/i);
    expect(trendMessage({ trend: 'insufficient_data' })).toMatch(/at least 4 days/);
  });
});

describe('computeBranchProcurement', () => {
  const chicken = { ingredient_name: 'Chicken Thigh', unit: 'kg', quantity_on_hand: 9 };
  const bom = [
    { item_id: 1, ingredient_id: 10, quantity_per_unit: 0.25 }, // Adobo
    { item_id: 2, ingredient_id: 10, quantity_per_unit: 0.2 },  // Curry shares the chicken
  ];
  const base = {
    itemAverages: new Map([[1, 20], [2, 10]]),
    bomRows: bom,
    stockByIngredient: new Map([[10, chicken]]),
    leadTimeDays: 2,
    safetyStockDays: 1,
  };

  it('adds up demand across every dish that uses the ingredient (the worked example in the paper)', () => {
    const [r] = computeBranchProcurement(base);
    expect(r.daily_demand).toBe(7); // 20 x 0.25 + 10 x 0.20
    expect(r.horizon_days).toBe(3);
    expect(r.reorder_qty).toBe(12); // 7 x 3 - 9
    expect(r.days_of_cover).toBe(1.3);
    expect(r.urgent).toBe(true); // 1.3 days of stock, 2 days to get more
    expect(r.contributors.map((c) => c.item_id)).toEqual([1, 2]); // biggest user first
  });

  it('recommends nothing when stock already covers the horizon', () => {
    const stock = new Map([[10, { ...chicken, quantity_on_hand: 21 }]]); // exactly 7 x 3
    expect(computeBranchProcurement({ ...base, stockByIngredient: stock })).toEqual([]);
  });

  it('is not urgent when stock outlasts the supplier lead time', () => {
    const stock = new Map([[10, { ...chicken, quantity_on_hand: 15 }]]); // 2.1 days of cover
    const [r] = computeBranchProcurement({ ...base, stockByIngredient: stock });
    expect(r.reorder_qty).toBe(6);
    expect(r.urgent).toBe(false);
  });

  it('skips ingredients the branch does not stock, and dishes that did not sell', () => {
    expect(computeBranchProcurement({ ...base, stockByIngredient: new Map() })).toEqual([]);
    expect(computeBranchProcurement({ ...base, itemAverages: new Map([[1, 0], [2, 0]]) })).toEqual([]);
  });

  it('lists urgent ingredients first, then the least cover', () => {
    const results = computeBranchProcurement({
      itemAverages: new Map([[1, 10], [2, 10]]),
      bomRows: [
        { item_id: 1, ingredient_id: 10, quantity_per_unit: 1 },
        { item_id: 2, ingredient_id: 11, quantity_per_unit: 1 },
      ],
      stockByIngredient: new Map([
        [10, { ingredient_name: 'Plenty', unit: 'kg', quantity_on_hand: 25 }], // 2.5 days: not urgent
        [11, { ingredient_name: 'Nearly out', unit: 'kg', quantity_on_hand: 5 }], // 0.5 days: urgent
      ]),
      leadTimeDays: 2,
      safetyStockDays: 1,
    });
    expect(results.map((r) => r.ingredient_name)).toEqual(['Nearly out', 'Plenty']);
  });
});
