import { describe, expect, it } from 'vitest';
import { formatListDate } from './list-date';

const TZ = 'UTC';
const NOW = new Date('2026-08-04T12:00:00.000Z');

describe('formatListDate', () => {
  it.each([
    ['2026-08-04T11:59:55Z', 'Just now'],
    ['2026-08-04T11:59:00Z', '1 minute ago'],
    ['2026-08-04T11:55:00Z', '5 minutes ago'],
    ['2026-08-04T11:00:00Z', '1 hour ago'],
    ['2026-08-04T02:00:00Z', '10 hours ago'],
    ['2026-08-03T23:59:00Z', 'Yesterday'],
    ['2026-08-02T23:59:00Z', '02 Aug 2026'],
    ['2026-08-04T15:00:00Z', '04 Aug 2026'],
    [undefined, ''],
  ])('formats %s as %s', (date, label) => {
    expect(formatListDate(date, { now: NOW, timezone: TZ })).toBe(label);
  });

  it('switches at midnight in the publication timezone', () => {
    const now = new Date('2026-08-04T22:02:00Z');
    const beforeMidnight = '2026-08-04T21:57:00Z';
    expect(formatListDate(beforeMidnight, { now, timezone: 'Europe/Budapest' })).toBe('Yesterday');
    expect(formatListDate(beforeMidnight, { now, timezone: 'UTC' })).toBe('5 minutes ago');
    expect(formatListDate('2026-08-04T00:01:00Z', { now: new Date('2026-08-04T23:30:00Z') })).toBe(
      '23 hours ago',
    );
  });
});
