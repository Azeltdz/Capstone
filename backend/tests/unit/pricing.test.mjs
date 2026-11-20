import { describe, it, expect } from 'vitest';
import { requireSrc } from '../helpers/native.mjs';

const { calcOrderTotals, VAT_RATE, PWD_DISCOUNT_RATE } = requireSrc('utils/pricing');

describe('calcOrderTotals (prices include 12% VAT, PWD gets 20% off the VAT-exclusive price)', () => {
  it('uses the legal rates', () => {
    expect(VAT_RATE).toBe(0.12);
    expect(PWD_DISCOUNT_RATE).toBe(0.2);
  });

  it('regular order: the total is the sum of the prices and the VAT sits inside it', () => {
    expect(calcOrderTotals([{ price: 280, qty: 2, pwd: false }])).toEqual({
      subtotal: 560, vatableSales: 500, vatAmount: 60, vatExemptSales: 0, pwdDiscount: 0, total: 560,
    });
  });

  it('workflow example: 2 dishes at 280, one for the PWD, comes to 480', () => {
    expect(
      calcOrderTotals([
        { price: 280, qty: 1, pwd: false },
        { price: 280, qty: 1, pwd: true },
      ])
    ).toEqual({
      subtotal: 560, vatableSales: 250, vatAmount: 30, vatExemptSales: 250, pwdDiscount: 50, total: 480,
    });
  });

  it('an order that is all PWD: VAT removed, then 20% off', () => {
    expect(calcOrderTotals([{ price: 112, qty: 1, pwd: true }])).toEqual({
      subtotal: 112, vatableSales: 0, vatAmount: 0, vatExemptSales: 100, pwdDiscount: 20, total: 80,
    });
  });

  it('handles odd cents without losing a centavo', () => {
    const t = calcOrderTotals([{ price: 99, qty: 1, pwd: false }]);
    expect(t.vatableSales).toBe(88.39);
    expect(t.vatAmount).toBe(10.61);
    expect(t.total).toBe(99);
  });

  it('quantity multiplies the price before tax is worked out', () => {
    const t = calcOrderTotals([{ price: 45, qty: 3, pwd: false }]);
    expect(t.subtotal).toBe(135);
    expect(t.total).toBe(135);
  });

  it('an empty order is all zeros', () => {
    expect(calcOrderTotals([])).toEqual({
      subtotal: 0, vatableSales: 0, vatAmount: 0, vatExemptSales: 0, pwdDiscount: 0, total: 0,
    });
  });

  it('VAT plus VATable sales always equals the regular gross, and the discount is 20% of the exempt sales', () => {
    for (const price of [1, 9.99, 45, 149, 199.5, 1234.56]) {
      const regular = calcOrderTotals([{ price, qty: 3, pwd: false }]);
      expect(regular.vatableSales + regular.vatAmount).toBeCloseTo(price * 3, 2);
      expect(regular.total).toBeCloseTo(price * 3, 2);

      const pwd = calcOrderTotals([{ price, qty: 3, pwd: true }]);
      expect(pwd.pwdDiscount).toBeCloseTo(pwd.vatExemptSales * 0.2, 2);
      expect(pwd.total).toBeCloseTo(pwd.vatExemptSales - pwd.pwdDiscount, 2);
    }
  });
});
