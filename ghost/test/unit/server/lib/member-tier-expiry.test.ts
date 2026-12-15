import assert from 'node:assert/strict';
import {
  getMemberTierExpiryCutoff,
  hasMemberTierAccess,
} from '../../../../core/server/lib/member-tier-expiry';

describe('member tier expiry', function () {
  const now = new Date('2026-01-01T21:00:00-06:00');

  it('uses midnight on the supplied UTC date as the cutoff', function () {
    assert.equal(getMemberTierExpiryCutoff(now).toISOString(), '2026-01-02T00:00:00.000Z');
  });

  it.each([
    { expiryAt: '2026-01-01 23:59:59', hasAccess: false },
    { expiryAt: '2026-01-02 00:00:00', hasAccess: true },
    { expiryAt: new Date('2026-01-02T01:00:00Z'), hasAccess: true },
    { expiryAt: new Date('2026-01-03T00:00:00Z'), hasAccess: true },
    { expiryAt: null, hasAccess: true },
  ])('returns $hasAccess for expiry $expiryAt', function ({ expiryAt, hasAccess }) {
    assert.equal(hasMemberTierAccess(expiryAt, getMemberTierExpiryCutoff(now)), hasAccess);
  });
});
