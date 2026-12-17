import { describe, expect, it } from 'vitest';
import { memberStats, mrrStats, trendDates } from './use-frame-stats';

describe('frame stats', () => {
  it('uses 30 UTC days through today, including across month boundaries', () => {
    const dates = trendDates(new Date('2024-03-01T00:15:00Z'));
    expect(dates).toHaveLength(30);
    expect(dates[0]).toBe('2024-02-01');
    expect(dates.slice(-2)).toEqual(['2024-02-29', '2024-03-01']);
  });

  it('counts all member statuses each day and takes the displayed total from meta', () => {
    const row = { free: 10, paid: 2, comped: 1, paid_subscribed: 1, paid_canceled: 0 };
    expect(
      memberStats({
        stats: [
          { ...row, date: '2024-03-01' },
          { ...row, date: '2024-03-02', gift: 2 },
        ],
        meta: { totals: { free: 11, paid: 2, comped: 1, gift: 2 } },
      }),
    ).toEqual({ members: 16, memberTrend: [13, 15] });
  });

  it('carries the opening balance and later changes across quiet days in the top currency', () => {
    const dates = ['2024-03-01', '2024-03-02', '2024-03-03', '2024-03-04', '2024-03-05'];
    const result = mrrStats(
      {
        stats: [
          { date: '2024-03-02', currency: 'eur', mrr: 500 },
          { date: '2024-03-02', currency: 'usd', mrr: 900 },
          { date: '2024-03-03', currency: 'eur', mrr: 0 },
          { date: '2024-03-04', currency: 'eur', mrr: 1200 },
        ],
        meta: {
          totals: [
            { currency: 'usd', mrr: 900 },
            { currency: 'eur', mrr: 1200 },
          ],
        },
      },
      dates,
    );
    expect(result.mrr).toEqual({ amount: 1200, currency: 'eur' });
    expect(result.mrrTrend).toEqual([500, 500, 0, 1200, 1200]);
  });

  it('keeps totals without inventing a trend when history is missing', () => {
    const totals = [{ currency: 'usd', mrr: 700 }];
    expect(mrrStats({ stats: [], meta: { totals } }, ['2024-03-01'])).toEqual({
      mrr: { amount: 700, currency: 'usd' },
      mrrTrend: [],
    });
  });
});
