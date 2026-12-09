import assert from 'node:assert/strict';
import sinon from 'sinon';
import {
  GRANT_LIFETIME_MS,
  createGrant,
  isValidGrant,
} from '../../../../core/shared/private-site-access/grant';

const settingsCache = require('../../../../core/shared/settings-cache');
const privateSiteAccess = require('../../../../core/shared/private-site-access');

const keys = { accessCode: 'abc123', secret: 'test-theme-session-secret' };
const NOW = 1_700_000_000_000;

function issue(now = NOW) {
  const grant = createGrant(keys, now);
  assert.ok(grant);
  return grant;
}

describe('Private site grant', function () {
  it('is valid for the access code and secret it was signed with', function () {
    const { grant, expiresAt } = issue();

    assert.equal(expiresAt, NOW + GRANT_LIFETIME_MS);
    assert.equal(isValidGrant(grant, keys, NOW), true);
  });

  it('lives for a minute', function () {
    const { grant } = issue();

    assert.equal(GRANT_LIFETIME_MS, 60 * 1000);
    assert.equal(isValidGrant(grant, keys, NOW + GRANT_LIFETIME_MS - 1), true);
    assert.equal(isValidGrant(grant, keys, NOW + GRANT_LIFETIME_MS), false);
  });

  it('differs each time it is issued', function () {
    assert.notEqual(issue().grant, issue().grant);
  });

  it('is not valid after the access code changes', function () {
    const { grant } = issue();

    assert.equal(isValidGrant(grant, { ...keys, accessCode: 'def456' }, NOW), false);
  });

  it('is not valid under another secret', function () {
    const { grant } = issue();

    assert.equal(isValidGrant(grant, { ...keys, secret: 'other-secret' }, NOW), false);
  });

  it('is not valid with a changed expiry', function () {
    const { grant } = issue();
    const [, nonce, signature] = grant.split('.');
    const badGrant = `${NOW + GRANT_LIFETIME_MS * 10}.${nonce}.${signature}`;

    assert.equal(isValidGrant(badGrant, keys, NOW), false);
  });

  it('rejects malformed values', function () {
    const { grant } = issue();
    const [expiry, nonce, signature] = grant.split('.');

    for (const badGrant of [
      undefined,
      null,
      '',
      [grant],
      `${grant}.`,
      `${expiry}.${nonce}`,
      `x${expiry}.${nonce}.${signature}`,
      `0${grant}`,
      `${expiry}.${nonce.toUpperCase()}.${signature}`,
      `${expiry}.${nonce}.${signature.slice(1)}`,
      `${expiry}:${nonce}:${signature}`,
    ]) {
      assert.equal(isValidGrant(badGrant, keys, NOW), false, String(badGrant));
    }
  });

  it('is not issued or accepted without an access code', function () {
    const { grant } = issue();

    assert.equal(createGrant({ ...keys, accessCode: '' }, NOW), null);
    assert.equal(createGrant({ ...keys, accessCode: '   ' }, NOW), null);
    assert.equal(isValidGrant(grant, { ...keys, accessCode: '' }, NOW), false);
  });

  it('is not issued or accepted without a secret', function () {
    const { grant } = issue();

    assert.equal(createGrant({ ...keys, secret: '' }, NOW), null);
    assert.equal(isValidGrant(grant, { ...keys, secret: '' }, NOW), false);
  });

  describe('from the site settings', function () {
    let settings: Record<string, unknown>;

    beforeEach(function () {
      settings = {
        is_private: true,
        password: keys.accessCode,
        theme_session_secret: keys.secret,
      };
      sinon.stub(settingsCache, 'get').callsFake((key: unknown) => settings[String(key)]);
    });

    afterEach(function () {
      sinon.restore();
    });

    it('issues a grant the header check accepts', function () {
      const { grant } = privateSiteAccess.createGrant();

      assert.equal(
        privateSiteAccess.hasGrantHeader({ headers: { [privateSiteAccess.GRANT_HEADER]: grant } }),
        true,
      );
      assert.equal(privateSiteAccess.hasGrantHeader({ headers: {} }), false);
    });

    it('issues no grant when the site is not private', function () {
      settings.is_private = false;

      assert.equal(privateSiteAccess.createGrant(), null);
    });

    it('issues no grant when the site has no access code', function () {
      settings.password = '';

      assert.equal(privateSiteAccess.createGrant(), null);
    });

    it('issues no grant when the site has no secret', function () {
      settings.theme_session_secret = undefined;

      assert.equal(privateSiteAccess.createGrant(), null);
    });
  });
});
