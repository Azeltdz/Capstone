import { describe, it, expect } from 'vitest';
import { requireSrc } from '../helpers/native.mjs';

const { convert, UNITS } = requireSrc('constants/units');

describe('convert', () => {
  it('converts within weight, volume and count', () => {
    expect(convert(2, 'kg', 'g')).toBe(2000);
    expect(convert(250, 'g', 'kg')).toBe(0.25);
    expect(convert(1.5, 'L', 'mL')).toBe(1500);
    expect(convert(2, 'dozen', 'pcs')).toBe(24);
    expect(convert(6, 'pcs', 'dozen')).toBe(0.5);
  });

  it('returns the same number when the unit is unchanged, even for units that cannot convert', () => {
    expect(convert(3, 'pack', 'pack')).toBe(3);
    expect(convert(7, 'kg', 'kg')).toBe(7);
  });

  it('refuses to mix kinds, with a 400', () => {
    for (const [from, to] of [['kg', 'L'], ['g', 'pcs'], ['mL', 'dozen']]) {
      expect(() => convert(1, from, to)).toThrowError(`Can't convert ${from} to ${to}.`);
    }
    try {
      convert(1, 'kg', 'L');
    } catch (err) {
      expect(err.statusCode).toBe(400);
    }
  });

  it('refuses units whose size is unknown, and unknown units', () => {
    expect(() => convert(1, 'pack', 'bottle')).toThrow();
    expect(() => convert(1, 'pack', 'pcs')).toThrow();
    expect(() => convert(1, 'furlong', 'kg')).toThrow();
  });

  it('keeps three decimals', () => {
    expect(convert(1, 'g', 'kg')).toBe(0.001);
    expect(convert(0.4, 'g', 'kg')).toBe(0); // below one gram rounds to nothing, and the API then rejects it
  });

  it('knows ten units, each with a kind', () => {
    expect(Object.keys(UNITS)).toHaveLength(10);
  });
});
