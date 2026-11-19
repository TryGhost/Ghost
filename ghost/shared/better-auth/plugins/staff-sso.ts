// Types only: the package (and the SAML/XML libraries it imports) loads in
// loadSsoPlugin, which boot calls only where staff SSO is available
import type { sso, OIDCConfig, SSOUserResolution, SSOUserResolutionInput } from '@better-auth/sso';
import type { Knex } from 'knex';
import { shouldCreateInDevelopmentTables } from '../../../data/schema/in-development';
import { ghostSsoSchema } from '../ghost-models';
import { getKnexTransaction } from '../knex-adapter';

/**
 * Every site has at most one provider, so its id, and the callback URL
 * `/sso/callback/ghost`, stay the same whether it comes from config or Admin.
 */
export const STAFF_SSO_PROVIDER_ID = 'ghost';

/** SSO sessions go back through the identity provider after 7 days. */
export const SSO_SESSION_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export const STAFF_SSO_ERROR_CODES = {
  SSO_EMAIL_NOT_VERIFIED: 'SSO_EMAIL_NOT_VERIFIED',
  SSO_EMAIL_DOMAIN_NOT_ALLOWED: 'SSO_EMAIL_DOMAIN_NOT_ALLOWED',
  SSO_ACCOUNT_NOT_FOUND: 'SSO_ACCOUNT_NOT_FOUND',
  SSO_ACCOUNT_MISMATCH: 'SSO_ACCOUNT_MISMATCH',
} as const;

/** An OIDC provider with its endpoints resolved, so no runtime discovery runs. */
export type StaffSsoProvider = {
  issuer: string;
  domain: string;
  oidcConfig: OIDCConfig & {
    authorizationEndpoint: string;
    tokenEndpoint: string;
    jwksEndpoint: string;
  };
};

/** `@better-auth/sso`'s plugin factory */
export type SsoPluginFactory = typeof sso;

/** Imports `@better-auth/sso`; call only when isStaffSsoAvailable. */
export async function loadSsoPlugin(): Promise<SsoPluginFactory> {
  return (await import('@better-auth/sso')).sso;
}

export type StaffSsoOptions = {
  /** From loadSsoPlugin */
  sso: SsoPluginFactory;
  /** `auth:sso` from config, which wins over the `sso_providers` row */
  configProvider?: StaffSsoProvider | null;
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

type Database = Parameters<
  NonNullable<Parameters<typeof sso>[0]>['resolveUser'] & {}
>[1]['database'];

const reject = (code: keyof typeof STAFF_SSO_ERROR_CODES): SSOUserResolution => ({
  action: 'reject',
  code,
});

// `email_verified` arrives as a boolean or, from some providers, a string
const isTrue = (value: unknown) => value === true || value === 'true';

async function findProviderDomain(
  database: Database,
  providerId: string,
  configProvider: StaffSsoProvider | null | undefined,
): Promise<{ domain: string; emailVerifiedClaim: string } | null> {
  if (configProvider) {
    return {
      domain: configProvider.domain,
      emailVerifiedClaim: configProvider.oidcConfig.mapping?.emailVerified ?? 'email_verified',
    };
  }
  const row = await database.findOne<{ domain: string; oidcConfig?: string }>({
    model: 'ssoProvider',
    where: [{ field: 'providerId', value: providerId }],
  });
  if (!row) {
    return null;
  }
  const config = row.oidcConfig ? (JSON.parse(row.oidcConfig) as OIDCConfig) : undefined;
  return {
    domain: row.domain,
    emailVerifiedClaim: config?.mapping?.emailVerified ?? 'email_verified',
  };
}

/**
 * Matches a verified provider identity to existing staff or a pending invite,
 * never by Better Auth's `emailVerified` (always true in Ghost, plan §4.3):
 * the provider must assert the claim itself, and the email must be in the
 * provider's domain. `link` bypasses Better Auth's email-based account
 * linking; nothing else is ever created.
 */
export async function resolveStaffUser(
  input: SSOUserResolutionInput,
  database: Database,
  options: StaffSsoOptions,
): Promise<SSOUserResolution> {
  if (input.protocol !== 'oidc' || input.providerId !== STAFF_SSO_PROVIDER_ID) {
    return reject('SSO_ACCOUNT_NOT_FOUND');
  }
  const provider = await findProviderDomain(database, input.providerId, options.configProvider);
  if (!provider) {
    return reject('SSO_ACCOUNT_NOT_FOUND');
  }

  const claim =
    input.providerClaims[provider.emailVerifiedClaim] ??
    input.verifiedIdTokenClaims[provider.emailVerifiedClaim];
  if (!isTrue(claim)) {
    return reject('SSO_EMAIL_NOT_VERIFIED');
  }

  const email = input.providerUser.email.trim().toLowerCase();
  const domain = email.slice(email.lastIndexOf('@') + 1);
  if (!domain || domain !== provider.domain.trim().toLowerCase()) {
    return reject('SSO_EMAIL_DOMAIN_NOT_ALLOWED');
  }

  const user = await database.findOne<{ id: string }>({
    model: 'user',
    where: [{ field: 'email', value: email }],
  });
  if (user) {
    // One identity per user: a recycled email at the provider gets a new
    // subject, which must not inherit the account
    const bound = await database.findOne<{ accountId: string }>({
      model: 'account',
      where: [
        { field: 'userId', value: user.id },
        { field: 'providerId', value: input.providerId },
      ],
    });
    if (bound && bound.accountId !== input.accountKey.accountId) {
      return reject('SSO_ACCOUNT_MISMATCH');
    }
    return { action: 'link', userId: user.id, profile: 'preserve' };
  }

  const transacting = getKnexTransaction(database);
  if (!transacting) {
    throw new Error('SSO user resolution ran outside a Knex transaction');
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
 * Team SSO (OIDC only) on `@better-auth/sso`. Ghost writes the provider row
 * itself from the Admin API, so the plugin's provider-management routes are
 * disabled in `create-auth.ts`; only sign-in and the callback are served.
 */
export const ghostStaffSso = (options: StaffSsoOptions) =>
  options.sso({
    schema: ghostSsoSchema,
    defaultSSO: options.configProvider
      ? [
          {
            providerId: STAFF_SSO_PROVIDER_ID,
            domain: options.configProvider.domain,
            oidcConfig: options.configProvider.oidcConfig,
          },
        ]
      : undefined,
    // Belt and braces: resolveUser never answers `continue`, so nothing signs up
    disableImplicitSignUp: true,
    providersLimit: 0,
    resolveUser: (input, { database }) => resolveStaffUser(input, database, options),
  });

/**
 * Whether boot passes `staffSso` to `createAuth`. Off unless `auth:sso:enabled`
 * (false by default until GA, so a provider row can't turn it on in Ghost(Pro)
 * early), and only where in-development tables exist until `sso_providers`
 * graduates.
 */
export function isStaffSsoAvailable({ enabled }: { enabled: boolean }): boolean {
  return enabled === true && shouldCreateInDevelopmentTables();
}
