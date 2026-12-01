import assert from 'node:assert/strict';
import { getPublicAuth } from '../../../../core/server/auth/public-auth';

const config = (values: Record<string, unknown>) => ({
  getConfig: (key: string) => values[key],
});

describe('getPublicAuth', function () {
  it('is the legacy engine with Team SSO off', function () {
    const auth = getPublicAuth(config({ 'auth:engine': 'legacy', 'auth:sso': { issuer: 'x' } }));

    assert.deepEqual(auth, { engine: 'legacy', methods: { sso: { enabled: false } } });
  });

  it('turns Team SSO on only when auth:sso is set under better-auth', function () {
    const on = getPublicAuth(config({ 'auth:engine': 'better-auth', 'auth:sso': { issuer: 'x' } }));
    const off = getPublicAuth(config({ 'auth:engine': 'better-auth' }));

    assert.deepEqual(on.methods.sso, { enabled: true });
    assert.deepEqual(off, { engine: 'better-auth', methods: { sso: { enabled: false } } });
  });
});
