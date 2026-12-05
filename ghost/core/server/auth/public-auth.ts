import { shouldCreateInDevelopmentTables } from '../data/schema/in-development';

/**
 * What a signed-out Admin needs to know about staff sign-in, published on the
 * Admin API's `/site/`. Admin reads it before anyone signs in to pick its
 * client. A server without the field is older than the Better Auth client,
 * so Admin keeps the Ghost client.
 */
export type PublicAuth = {
  engine: 'legacy' | 'better-auth';
  /** Which Admin client to use; `better-auth` needs that engine */
  client: 'better-auth' | 'ghost';
  methods: {
    /** Authenticator apps can be used to sign in (some users may have one) */
    totp: boolean;
  };
};

export type PublicAuthDeps = {
  getConfig(key: string): unknown;
  isLabsSet(flag: string): boolean;
};

export async function getPublicAuth(deps: PublicAuthDeps): Promise<PublicAuth> {
  const engine = deps.getConfig('auth:engine') === 'better-auth' ? 'better-auth' : 'legacy';
  if (engine !== 'better-auth') {
    return { engine, client: 'ghost', methods: { totp: false } };
  }
  // `user_two_factors` is in development, and the twoFactor plugin only registered where it exists
  const totp = deps.isLabsSet('staffAuthenticatorApp') && shouldCreateInDevelopmentTables();
  // The app-code step has no compatibility route, so it brings the native client
  return { engine, client: totp ? 'better-auth' : 'ghost', methods: { totp } };
}
