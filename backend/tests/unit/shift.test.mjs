import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { isWithinHours, describeHours } = require('../../src/utils/shift.js');

// Manila has no daylight saving, so a fixed +08:00 offset is exact.
const at = (hhmm) => new Date(`2026-11-29T${hhmm}:00+08:00`);

describe('isWithinHours', () => {
  it('has no limit when either time is missing', () => {
    expect(isWithinHours(null, null, at('03:00'))).toBe(true);
    expect(isWithinHours('09:00', null, at('03:00'))).toBe(true);
    expect(isWithinHours(null, '22:00', at('03:00'))).toBe(true);
  });

  describe('a normal day, 9:00 AM to 10:00 PM', () => {
    it.each([
      ['08:29', false], ['08:30', true], ['09:00', true], ['15:00', true],
      ['22:00', true], ['23:00', true], ['23:01', false], ['03:00', false],
    ])('at %s the answer is %s', (time, expected) => {
      expect(isWithinHours('09:00:00', '22:00:00', at(time))).toBe(expected);
    });
  });

  describe('an overnight shift, 10:00 AM to 2:00 AM', () => {
    it.each([
      ['09:29', false], ['09:30', true], ['10:00', true], ['23:59', true],
      ['01:00', true], ['02:00', true], ['03:00', true], ['03:01', false], ['05:00', false],
    ])('at %s the answer is %s', (time, expected) => {
      expect(isWithinHours('10:00', '02:00', at(time))).toBe(expected);
    });
  });

  it('accepts the HH:MM:SS form the database returns', () => {
    expect(isWithinHours('09:00:00', '22:00:00', at('12:00'))).toBe(true);
  });
});

describe('describeHours', () => {
  it('writes the hours in 12-hour time', () => {
    expect(describeHours('09:00:00', '22:00:00')).toBe('9:00 AM to 10:00 PM');
    expect(describeHours('00:30', '12:00')).toBe('12:30 AM to 12:00 PM');
  });
});