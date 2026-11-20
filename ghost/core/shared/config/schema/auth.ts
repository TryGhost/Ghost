import { z } from 'zod';
import { httpUrl, knownKeys } from './primitives';

const engineDescription =
  'Staff authentication engine. `better-auth` is in development and needs MySQL; on SQLite Ghost uses `legacy` and logs a warning.';

const legacyAuth = knownKeys('auth', {
  engine: z.literal('legacy').meta({ description: engineDescription }),
});

/**
 * A provider from config, for Ghost(Pro) and self-hosters. Wins over a
 * provider configured in Admin, which then shows it read-only. The client
 * secret never reaches Admin config.
 */
export const authSsoProvider = z
  .object({
    issuer: httpUrl().meta({ description: 'OIDC issuer; discovery runs at boot' }),
    clientId: z.string().min(1),
    clientSecret: z.string().min(1),
    domain: z
      .string()
      .regex(/^[a-z0-9.-]+\.[a-z]{2,}$/i, 'A bare domain such as example.com')
      .meta({ description: 'Staff emails must be in this domain' }),
    required: z.boolean().default(false).meta({
      description:
        'Require SSO for every staff user, the Owner included. Turning it on signs out non-SSO sessions and revokes staff API tokens at the next boot.',
    }),
    allowPrivateIssuer: z.boolean().default(false).meta({
      description:
        'Let Ghost fetch from an identity provider on a private network (such as Keycloak on 10.x or localhost)',
    }),
    emailVerifiedClaim: z.string().default('email_verified').meta({
      description:
        'Claim that asserts the email is verified, e.g. `xms_edov` on Microsoft Entra ID',
    }),
  })
  .meta({ description: 'Staff single sign-on provider (OIDC)' });

/**
 * Staff SSO. Off by default until GA, so neither a config provider nor an
 * Admin-configured row turns it on by itself; Ghost(Pro) and self-hosters
 * opt in with `enabled`.
 */
export const authSso = z.object({
  enabled: z.boolean().default(false).meta({
    description: 'Serve staff SSO (sign-in, provider settings, Require SSO). Off until GA.',
  }),
  provider: authSsoProvider.optional(),
});

export type AuthSso = z.infer<typeof authSso>;

/** Keys only Better Auth reads go here, so a legacy config cannot carry them. */
const betterAuth = knownKeys('auth', {
  engine: z.literal('better-auth').meta({ description: engineDescription }),
  sso: authSso.default({ enabled: false }),
});

/**
 * Staff authentication, a union on `engine`. The engine decides what boot
 * builds and how Express is wired. defaults.json supplies it, so it is always
 * present.
 *
 * Closed per engine: a key the chosen engine does not read, such as a Better
 * Auth option under `legacy`, is reported and stripped by `knownKeys`.
 */
export const auth = z.discriminatedUnion('engine', [legacyAuth, betterAuth]).meta({
  description: 'Staff authentication. Every other key depends on `engine`.',
  examples: [{ engine: 'legacy' }, { engine: 'better-auth' }],
});

export type AuthConfig = z.output<typeof auth>;
export type AuthEngine = AuthConfig['engine'];
