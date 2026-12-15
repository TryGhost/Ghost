import type { Knex } from 'knex';
import { shouldCreateInDevelopmentTables } from '../data/schema/in-development';

/**
 * What a signed-out Admin needs to know about staff sign-in, published on the
 * Admin API's `/site/`. Admin reads it before anyone signs in: it picks the
 * client, offers SSO, and hides the password form when SSO is required. A
 * server without the field is older than the Better Auth client, so Admin
 * keeps the Ghost client.
 */
export type PublicAuth = {
  engine: 'legacy' | 'better-auth';
  /**
   * Which Admin client to use. `better-auth` needs that engine, and follows the
   * `betterAuthAdminClient` flag or any method only the native endpoints serve.
   */
  client: 'better-auth' | 'ghost';
  methods: {
    sso: {
      enabled: boolean;
      required: boolean;
      /** The Owner can sign in with a recovery code; config-managed providers have none */
      recovery: boolean;
    };
    /** Authenticator apps can be used to sign in (some users may have one) */
    totp: boolean;
  };
};

export type PublicAuthDeps = {
  getConfig(key: string): unknown;
  isLabsSet(flag: string): boolean;
  /** Read only where staff SSO is available, so `sso_providers` exists */
  db: Knex;
};

// Not imported from shared/better-auth, which the legacy engine never loads
const STAFF_SSO_PROVIDER_ID = 'ghost';

const OFF: PublicAuth['methods'] = {
  sso: { enabled: false, required: false, recovery: false },
  totp: false,
};

async function resolveSso(deps: PublicAuthDeps): Promise<PublicAuth['methods']['sso']> {
  // isStaffSsoAvailable's rule
  if (deps.getConfig('auth:sso:enabled') !== true || !shouldCreateInDevelopmentTables()) {
    return OFF.sso;
  }
  // Config wins over the row, as in the sso plugin
  const configProvider = deps.getConfig('auth:sso:provider') as { required?: boolean } | undefined;
  if (configProvider) {
    return { enabled: true, required: configProvider.required === true, recovery: false };
  }
  const row = await deps
    .db('sso_providers')
    .where({ provider_id: STAFF_SSO_PROVIDER_ID })
    .first('required');
  const required = Boolean(row?.required);
  return row ? { enabled: true, required, recovery: required } : OFF.sso;
}

export async function getPublicAuth(deps: PublicAuthDeps): Promise<PublicAuth> {
  const engine = deps.getConfig('auth:engine') === 'better-auth' ? 'better-auth' : 'legacy';
  if (engine !== 'better-auth') {
    return { engine, client: 'ghost', methods: OFF };
  }
  const methods = {
    sso: await resolveSso(deps),
    // `user_two_factors` is in development until the feature graduates
    totp: deps.isLabsSet('staffAuthenticatorApp') && shouldCreateInDevelopmentTables(),
  };
  // SSO and authenticator apps have no compatibility route, so they bring the native client
  const native = deps.isLabsSet('betterAuthAdminClient') || methods.sso.enabled || methods.totp;
  return { engine, client: native ? 'better-auth' : 'ghost', methods };
}
