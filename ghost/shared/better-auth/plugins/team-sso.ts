// Types only: bootstrap imports the package, and the SAML/XML libraries it brings, only when
// Team SSO is configured, and passes its plugin factory in
import type { sso, OIDCConfig, SSOUserResolution, SSOUserResolutionInput } from '@better-auth/sso';
import errors from '@tryghost/errors';
import type { Knex } from 'knex';
import { getKnexTransaction } from '../knex-adapter';

/**
 * A site has one provider, so its id, and the callback URL
 * `/sso/callback/ghost`, never change.
 */
export const TEAM_SSO_PROVIDER_ID = 'ghost';

/** Stored in `user_sessions.method` */
export const TEAM_SSO_METHOD = 'team_sso';

/** Team SSO sessions go back through the identity provider after 7 days. */
export const TEAM_SSO_SESSION_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** Codes a refused sign-in redirects to Admin with, as `?error=` */
export const TEAM_SSO_ERROR_CODES = {
  SSO_EMAIL_NOT_VERIFIED: 'SSO_EMAIL_NOT_VERIFIED',
  SSO_EMAIL_DOMAIN_NOT_ALLOWED: 'SSO_EMAIL_DOMAIN_NOT_ALLOWED',
  SSO_ACCOUNT_NOT_FOUND: 'SSO_ACCOUNT_NOT_FOUND',
  SSO_ACCOUNT_MISMATCH: 'SSO_ACCOUNT_MISMATCH',
} as const;

/** The configured provider, with its endpoints discovered at boot. */
export type TeamSsoProvider = {
  issuer: string;
  domain: string;
  emailVerifiedClaim: string;
  oidcConfig: OIDCConfig & {
    authorizationEndpoint: string;
    tokenEndpoint: string;
    jwksEndpoint: string;
  };
};

/** `@better-auth/sso`'s plugin factory */
export type SsoPluginFactory = typeof sso;

export type TeamSsoOptions = {
  /** `@better-auth/sso`'s `sso`, which bootstrap imports only when Team SSO is configured */
  sso: SsoPluginFactory;
  provider: TeamSsoProvider;
  /**
   * Accepts the email's pending invite inside the sign-in transaction, keeping
   * its role. Resolves to the new user's id, or null when there is no invite.
   */
  acceptInvite(invite: {
    email: string;
    name: string;
    transacting: Knex.Transaction;
  }): Promise<string | null>;
};

/** Team SSO as bootstrap builds it from `auth:sso`, with the provider discovered */
export type TeamSsoDeps = TeamSsoOptions & {
  /** Origins Better Auth may fetch from although they aren't public */
  trustedOrigins: string[];
};

type Database = Parameters<
  NonNullable<Parameters<typeof sso>[0]>['resolveUser'] & {}
>[1]['database'];

const reject = (code: keyof typeof TEAM_SSO_ERROR_CODES): SSOUserResolution => ({
  action: 'reject',
  code,
});

// `email_verified` arrives as a boolean or, from some providers, a string
const isTrue = (value: unknown) => value === true || value === 'true';

/**
 * Matches a verified provider identity to existing staff or a pending invite,
 * never by Better Auth's `emailVerified`, which is always true in Ghost (plan
 * §4.3): the provider must assert the verified-email claim itself, and the
 * email must be in the configured domain. `link` bypasses Better Auth's
 * email-based account linking, and nothing else ever signs up.
 */
export async function resolveTeamSsoUser(
  input: SSOUserResolutionInput,
  database: Database,
  options: Pick<TeamSsoOptions, 'provider' | 'acceptInvite'>,
): Promise<SSOUserResolution> {
  if (input.protocol !== 'oidc' || input.providerId !== TEAM_SSO_PROVIDER_ID) {
    return reject('SSO_ACCOUNT_NOT_FOUND');
  }
  const { provider } = options;

  // Userinfo when the provider has one, else the verified ID token
  const claim =
    input.providerClaims[provider.emailVerifiedClaim] ??
    input.verifiedIdTokenClaims[provider.emailVerifiedClaim];
  if (!isTrue(claim)) {
    return reject('SSO_EMAIL_NOT_VERIFIED');
  }

  const email = input.providerUser.email.trim().toLowerCase();
  const domain = email.slice(email.lastIndexOf('@') + 1);
  if (!domain || domain !== provider.domain) {
    return reject('SSO_EMAIL_DOMAIN_NOT_ALLOWED');
  }

  // MySQL's collation compares emails case-insensitively
  const user = await database.findOne<{ id: string }>({
    model: 'user',
    where: [{ field: 'email', value: email }],
  });
  if (user) {
    // One identity per user: an email recycled at the provider comes with a
    // new subject, which must not inherit the account
    const bound = await database.findOne<{ accountId: string }>({
      model: 'account',
      where: [
        { field: 'userId', value: user.id },
        { field: 'providerId', value: TEAM_SSO_PROVIDER_ID },
      ],
    });
    if (bound && bound.accountId !== input.accountKey.accountId) {
      return reject('SSO_ACCOUNT_MISMATCH');
    }
    return { action: 'link', userId: user.id, profile: 'preserve' };
  }

  const transacting = getKnexTransaction(database);
  if (!transacting) {
    throw new errors.IncorrectUsageError({
      message: 'Team SSO user resolution ran outside a Knex transaction',
    });
  }
  const invitedUserId = await options.acceptInvite({
    email,
    name: input.providerUser.name || email,
    transacting,
  });
  if (invitedUserId) {
    return { action: 'link', userId: invitedUserId, profile: 'preserve' };
  }
  return reject('SSO_ACCOUNT_NOT_FOUND');
}

/**
 * Team SSO on `@better-auth/sso`, OIDC only, with the one provider from
 * config. The plugin's provider-management and SAML routes are disabled in
 * `create-auth.ts`; only sign-in and the callback are served.
 */
export const ghostTeamSso = (options: TeamSsoOptions) =>
  options.sso({
    defaultSSO: [
      {
        providerId: TEAM_SSO_PROVIDER_ID,
        domain: options.provider.domain,
        oidcConfig: options.provider.oidcConfig,
      },
    ],
    // Belt and braces: resolveUser never answers `continue`, so nothing signs up
    disableImplicitSignUp: true,
    providersLimit: 0,
    resolveUser: (input, { database }) => resolveTeamSsoUser(input, database, options),
  });
