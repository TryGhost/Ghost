import { calculateDiscount } from '../../src/utils/discount';

describe('calculateDiscount', () => {
  test('returns zero for a tier with only a monthly price', () => {
    expect(calculateDiscount(1000, undefined)).toBe(0);
  });

  test('returns zero for a tier with only a yearly price', () => {
    expect(calculateDiscount(undefined, 10000)).toBe(0);
  });
});
