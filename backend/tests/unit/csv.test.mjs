import { describe, it, expect } from 'vitest';
import { requireSrc } from '../helpers/native.mjs';

const { toCsv } = requireSrc('utils/csv');

describe('toCsv', () => {
  it('starts with a byte-order mark so Excel reads accents correctly, and uses CRLF line breaks', () => {
    const csv = toCsv(['A', 'B'], [['x', 'y']]);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toBe('\uFEFF"A","B"\r\n"x","y"\r\n');
  });

  it('doubles embedded quotes and keeps commas and new lines inside the cell', () => {
    expect(toCsv(['n'], [['He said "hi", then left\nbye']])).toContain('"He said ""hi"", then left\nbye"');
  });

  it('defuses spreadsheet formulas typed into text fields (CSV injection)', () => {
    for (const evil of ['=1+1', '+SUM(A1)', '-2+3', '@cmd', '\t=1', '\r=1']) {
      expect(toCsv(['n'], [[evil]])).toContain(`"'${evil}"`);
    }
  });

  it('leaves real numbers alone, including negative ones', () => {
    expect(toCsv(['n'], [[-5, 12.5, 0]])).toContain('"-5","12.5","0"');
  });

  it('writes null and undefined as empty cells', () => {
    expect(toCsv(['a', 'b'], [[null, undefined]])).toContain('"",""');
  });
});
