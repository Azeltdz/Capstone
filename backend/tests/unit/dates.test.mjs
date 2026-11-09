import { describe, it, expect, afterEach, vi } from 'vitest';
import { requireSrc } from '../helpers/native.mjs';

const { shiftDate, dateRange, monthRange, manilaToday } = requireSrc('utils/dates');

afterEach(() => vi.useRealTimers());

describe('date helpers', () => {
  it('shifts dates across month, year and leap-day boundaries', () => {
    expect(shiftDate('2026-10-01', -1)).toBe('2026-09-30');
    expect(shiftDate('2026-12-31', 1)).toBe('2027-01-01');
    expect(shiftDate('2028-02-28', 1)).toBe('2028-02-29');
    expect(shiftDate('2027-02-28', 1)).toBe('2027-03-01');
  });

  it('builds inclusive day and month ranges', () => {
    expect(dateRange('2026-09-29', '2026-10-02')).toEqual(['2026-09-29', '2026-09-30', '2026-10-01', '2026-10-02']);
    expect(dateRange('2026-10-02', '2026-10-02')).toEqual(['2026-10-02']);
    expect(dateRange('2026-10-03', '2026-10-02')).toEqual([]);
    expect(monthRange('2025-11', '2026-02')).toEqual(['2025-11', '2025-12', '2026-01', '2026-02']);
  });

  it('uses the Manila calendar day, not the UTC day', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-01T15:59:00Z')); // 11:59 PM in Manila
    expect(manilaToday()).toBe('2026-10-01');
    vi.setSystemTime(new Date('2026-10-01T16:00:00Z')); // midnight in Manila
    expect(manilaToday()).toBe('2026-10-02');
    vi.setSystemTime(new Date('2026-10-01T23:30:00Z')); // 7:30 AM tomorrow in Manila, still "today" in UTC
    expect(manilaToday()).toBe('2026-10-02');
  });
});
