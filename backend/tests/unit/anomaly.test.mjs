import { describe, it, expect } from 'vitest';
import { requireSrc } from '../helpers/native.mjs';

const { evaluatePace, MIN_BASELINE } = requireSrc('utils/anomaly');

describe('evaluatePace (branch pace flag)', () => {
  it('flags a branch exactly at the threshold or below it', () => {
    expect(evaluatePace({ today_count: 8, baseline_avg: 10 }, 20)).toMatchObject({ flagged: true, percentBelow: 20 });
    expect(evaluatePace({ today_count: 2, baseline_avg: 10 }, 20).flagged).toBe(true);
  });

  it('does not flag a branch just inside the threshold', () => {
    expect(evaluatePace({ today_count: 9, baseline_avg: 10 }, 20)).toMatchObject({ flagged: false, percentBelow: 10 });
  });

  it('never reports a negative gap when the branch is ahead of its usual pace', () => {
    expect(evaluatePace({ today_count: 15, baseline_avg: 10 }, 20)).toMatchObject({ flagged: false, percentBelow: 0 });
  });

  it('does not judge a branch with too little history', () => {
    expect(MIN_BASELINE).toBe(3);
    expect(evaluatePace({ today_count: 0, baseline_avg: 2.9 }, 20)).toMatchObject({ flagged: false, percentBelow: 0 });
    expect(evaluatePace({ today_count: 0, baseline_avg: 3 }, 20).flagged).toBe(true);
    expect(evaluatePace({ today_count: 0, baseline_avg: 0 }, 20).flagged).toBe(false);
  });

  it('rounds the gap to one decimal and accepts numbers that arrive as strings', () => {
    expect(evaluatePace({ today_count: '5', baseline_avg: '7' }, 20).percentBelow).toBe(28.6);
  });
});
