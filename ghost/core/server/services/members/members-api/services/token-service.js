const jwt = require('jsonwebtoken');
const crypto = require('crypto');

// A token's `scope` declares its purpose. Only identity tokens may act as a
// member; entitlement tokens are read-only and handed to integrations.
const IDENTITY_TOKEN_SCOPE = 'members:identity';
const ENTITLEMENT_TOKEN_SCOPE = 'members:entitlements:read';
// Content tokens let a client read gated content from the Content API as
// a member. They can't act as the member, and they carry a hash of the session
// they came from, so signing out everywhere revokes them at once.
const CONTENT_TOKEN_SCOPE = 'members:content:read';
const CONTENT_TOKEN_AUDIENCE = 'content';

/**
 * Hash of a member's session id (`transient_id`), so a token can be checked
 * against the current session without carrying the session id itself.
 * @param {string} transientId
 */
function hashSessionId(transientId) {
  return crypto.createHash('sha256').update(transientId).digest('base64url');
}

module.exports = class TokenService {
  /**
   * @param {object} deps
   * @param {import('../../../signing-keys').SigningKeyProvider} deps.signingKeys
   * @param {string} deps.issuer
   */
  constructor({ signingKeys, issuer }) {
    this._signingKeys = signingKeys;
    this._issuer = issuer;
  }

  async encodeIdentityToken({ sub }) {
    const { privateKey, kid, legacy } = await this._signingKeys.getSigningKey();
    return jwt.sign(
      {
        sub,
        kid,
        scope: IDENTITY_TOKEN_SCOPE,
      },
      privateKey,
      {
        keyid: kid,
        algorithm: 'RS512',
        allowInsecureKeySizes: legacy,
        audience: this._issuer,
        expiresIn: '10m',
        issuer: this._issuer,
      },
    );
  }

  async encodeEntitlementToken({ sub, memberUuid, paid, activeTierIds = [] }) {
    const { privateKey, kid, legacy } = await this._signingKeys.getSigningKey();

    return jwt.sign(
      {
        sub,
        kid,
        scope: ENTITLEMENT_TOKEN_SCOPE,
        member_uuid: memberUuid,
        paid,
        active_tier_ids: activeTierIds,
        jti: crypto.randomUUID(),
      },
      privateKey,
      {
        keyid: kid,
        algorithm: 'RS512',
        allowInsecureKeySizes: legacy,
        audience: this._issuer,
        expiresIn: '5m',
        issuer: this._issuer,
      },
    );
  }

  async encodeContentToken({ sub, transientId }) {
    const { privateKey, kid, legacy } = await this._signingKeys.getSigningKey();

    return jwt.sign(
      {
        sub,
        kid,
        scope: CONTENT_TOKEN_SCOPE,
        sid: hashSessionId(transientId),
      },
      privateKey,
      {
        keyid: kid,
        algorithm: 'RS512',
        allowInsecureKeySizes: legacy,
        audience: CONTENT_TOKEN_AUDIENCE,
        expiresIn: '5m',
        issuer: this._issuer,
      },
    );
  }

  /**
   * Decode and verify a member *content* token. Throws jsonwebtoken's errors,
   * so callers can tell an expired token (`TokenExpiredError`) from a bad one.
   *
   * @param {string} token
   * @returns {Promise<{sub: string, sid: string}>}
   */
  async decodeContentToken(token) {
    const kid = jwt.decode(token, { complete: true })?.header?.kid;
    const result = jwt.verify(token, await this._signingKeys.getVerificationKey(kid), {
      algorithms: ['RS512'],
      issuer: this._issuer,
      audience: CONTENT_TOKEN_AUDIENCE,
    });

    if (
      typeof result === 'string' ||
      result.scope !== CONTENT_TOKEN_SCOPE ||
      typeof result.sub !== 'string' ||
      typeof result.sid !== 'string'
    ) {
      throw new jwt.JsonWebTokenError('Only content tokens can read content as a member');
    }

    return { sub: result.sub, sid: result.sid };
  }

  /**
   * Whether a content token's `sid` names this session id.
   * @param {string} sid
   * @param {string} transientId
   */
  isSameSession(sid, transientId) {
    const expected = Buffer.from(hashSessionId(transientId));
    const actual = Buffer.from(sid);
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  }

  /**
   * Decode and verify a member *identity* token.
   *
   * Identity and entitlement tokens are signed with the same key and share the
   * same issuer/audience, so a signature check alone cannot tell them apart.
   * They are distinguished by `scope`: only tokens scoped `members:identity`
   * may act as the member. Read-only entitlement tokens
   * (`members:entitlements:read`) are handed to integrations and must never be
   * accepted on state-changing endpoints.
   *
   * @param {string} token
   * @returns {Promise<jwt.JwtPayload>}
   */
  async decodeToken(token) {
    const kid = jwt.decode(token, { complete: true })?.header?.kid;
    const result = jwt.verify(token, await this._signingKeys.getVerificationKey(kid), {
      algorithms: ['RS512'],
      issuer: this._issuer,
    });

    if (typeof result === 'string') {
      return { sub: result };
    }

    if (result.scope !== IDENTITY_TOKEN_SCOPE) {
      throw new jwt.JsonWebTokenError('Only identity tokens can act as a member');
    }

    return result;
  }

  async getPublicKeys() {
    return this._signingKeys.getJwks();
  }
};
