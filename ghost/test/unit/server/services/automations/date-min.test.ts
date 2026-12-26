import assert from 'node:assert/strict';
import { dateMin } from '../../../../../core/server/services/automations/util/date-min';

describe('dateMin', function () {
  it('returns null when there are no dates', function () {
    assert.equal(dateMin(), null);
    assert.equal(dateMin(null, null), null);
  });

  it('returns the earliest date, ignoring nulls', function () {
    const early = new Date('2026-01-01T00:00:00Z');
    const late = new Date('2026-02-01T00:00:00Z');

    assert.equal(dateMin(null, late, early, null), early);
    assert.equal(dateMin(early, late), early);
  });
});
