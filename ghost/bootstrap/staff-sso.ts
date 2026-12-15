import type { Knex } from 'knex';
import type loggingFactory from '@tryghost/logging/factory';
import type { AuthSso } from '../core/shared/config/schema/auth';
import { acceptInviteForSso } from '../core/server/auth/better-auth/sso-invites';
import { shouldCreateInDevelopmentTables } from '../core/server/data/schema/in-development';
import type { CreateAuthDeps, StaffSsoProvider } from '../shared/better-auth';

// The Better Auth module's STAFF_SSO_PROVIDER_ID: the site's one provider
const STAFF_SSO_PROVIDER_ID = 'ghost';

/**
 * Whether boot passes `staffSso` to `createAuth`: `auth:sso:enabled` (off until
 * GA) and only where in-development tables exist until `sso_providers` graduates.
 */
export function isStaffSsoAvailable(enabled: boolean): boolean {
  return enabled === true && shouldCreateInDevelopmentTables();
}

/**
 * Spike (P-PLA-407, sign-in UI): the boot wiring the backend spike left to its
 * PR 2, enough to sign in through a config provider on a running Ghost. Not the
 * build's version: token revocation is a no-op and only config providers are
 * discovered at boot (an Admin-configured row stores its own endpoints).
 */
export async function buildStaffSso({
  sso,
  db,
  logger,
}: {
  sso: AuthSso | undefined;
  db: Knex;
  logger: Pick<loggingFactory.GhostLogger, 'warn'>;
}): Promise<CreateAuthDeps['staffSso']> {
  if (!sso || !isStaffSsoAvailable(sso.enabled)) {
    return undefined;
  }
  // Loaded only here, so other sites never import its SAML and XML libraries
  const { discoverOIDCConfig, sso: ssoPlugin } = await import('@better-auth/sso');
  const provider = sso.provider;
  const issuerOrigin = provider ? new URL(provider.issuer).origin : null;
  const privateIssuerOrigins = provider?.allowPrivateIssuer && issuerOrigin ? [issuerOrigin] : [];

  let configProvider: StaffSsoProvider | null = null;
  if (provider) {
    // Ghost discovers, never the plugin, so the issuer needn't be a trusted origin (sso-spike.md §2)
    const discovered = await discoverOIDCConfig({
      issuer: provider.issuer,
      isTrustedOrigin: (url: string) => new URL(url).origin === issuerOrigin,
    });
    const { clientId, clientSecret } = provider;
    configProvider = {
      issuer: provider.issuer,
      domain: provider.domain,
      oidcConfig: {
        ...discovered,
        clientId,
        clientSecret,
        pkce: true,
        scopes: ['openid', 'email', 'profile'],
        mapping: { emailVerified: provider.emailVerifiedClaim },
        authorizationEndpoint: discovered.authorizationEndpoint,
        tokenEndpoint: discovered.tokenEndpoint,
        jwksEndpoint: discovered.jwksEndpoint,
      },
    };
  }

  const providerRow = () =>
    db('sso_providers').where({ provider_id: STAFF_SSO_PROVIDER_ID }).first();

  return {
    sso: ssoPlugin,
    configProvider,
    privateIssuerOrigins,
    acceptInvite: acceptInviteForSso,
    async isSsoRequired() {
      if (provider) {
        return provider.required === true;
      }
      return Boolean((await providerRow())?.required);
    },
    async isOwner(userId) {
      const owner = await db('roles_users')
        .join('roles', 'roles.id', 'roles_users.role_id')
        .where({ 'roles_users.user_id': userId, 'roles.name': 'Owner' })
        .first('roles_users.id');
      return Boolean(owner);
    },
    async revokeStaffTokens() {
      logger.warn('Staff SSO spike: staff token revocation is not wired');
    },
    async setRequired(required) {
      await db('sso_providers').where({ provider_id: STAFF_SSO_PROVIDER_ID }).update({ required });
    },
  };
}
