import type { GhostLogger } from '@tryghost/logging';
import type { TeamSsoDeps } from '../shared/better-auth';

/** `auth:sso`, as Ghost's config schema validates it */
export type TeamSsoConfig = {
  issuer: string;
  clientId: string;
  clientSecret: string;
  domain: string;
  emailVerifiedClaim: string;
  allowPrivateIssuer: boolean;
};

/**
 * Team SSO from `auth:sso`, or undefined, for Better Auth's dependencies. Only
 * here is `@better-auth/sso` imported, with the SAML/XML libraries it brings,
 * so a site without `auth:sso` never loads them. Ghost reads the provider's
 * discovery document itself, never the plugin, so the issuer needn't be a
 * trusted origin. A provider that can't be reached leaves Team SSO off until
 * the next boot rather than failing it.
 */
export async function buildTeamSso({
  sso,
  logger,
  acceptInvite,
}: {
  sso: TeamSsoConfig | undefined;
  logger: Pick<GhostLogger, 'error'>;
  /** Ghost's invite acceptance, which writes through Bookshelf in Better Auth's transaction */
  acceptInvite: TeamSsoDeps['acceptInvite'];
}): Promise<TeamSsoDeps | undefined> {
  if (!sso) {
    return undefined;
  }
  const issuerOrigin = new URL(sso.issuer).origin;

  try {
    const { discoverOIDCConfig, sso: ssoPlugin } = await import('@better-auth/sso');
    const discovered = await discoverOIDCConfig({
      issuer: sso.issuer,
      // Discovery only; the endpoints it returns must be public unless allowPrivateIssuer
      isTrustedOrigin: (url: string) => new URL(url).origin === issuerOrigin,
    });
    return {
      sso: ssoPlugin,
      provider: {
        issuer: sso.issuer,
        domain: sso.domain,
        emailVerifiedClaim: sso.emailVerifiedClaim,
        oidcConfig: {
          ...discovered,
          clientId: sso.clientId,
          clientSecret: sso.clientSecret,
          pkce: true,
          scopes: ['openid', 'email', 'profile'],
          mapping: { emailVerified: sso.emailVerifiedClaim },
          authorizationEndpoint: discovered.authorizationEndpoint,
          tokenEndpoint: discovered.tokenEndpoint,
          jwksEndpoint: discovered.jwksEndpoint,
        },
      },
      acceptInvite,
      trustedOrigins: sso.allowPrivateIssuer ? [issuerOrigin] : [],
    };
  } catch (err) {
    logger.error(err, `Team SSO is off: could not read ${sso.issuer}'s discovery document`);
    return undefined;
  }
}
