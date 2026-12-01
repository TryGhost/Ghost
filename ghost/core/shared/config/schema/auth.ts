import { z } from 'zod';
import { httpUrl, knownKeys } from './primitives';

const engineDescription =
  'Staff authentication engine. `better-auth` is in development and needs MySQL; on SQLite Ghost uses `legacy` and logs a warning.';

const legacyAuth = knownKeys('auth', {
  engine: z.literal('legacy').meta({ description: engineDescription }),
});

/**
 * Team SSO's identity provider (OIDC). Set, it turns Team SSO on; there is no
 * other way to configure it yet. The client secret never leaves the server.
 */
export const authSso = knownKeys('auth:sso', {
  issuer: httpUrl().meta({
    description: 'OIDC issuer URL; Ghost reads its discovery document at boot',
    examples: ['https://accounts.google.com', 'https://login.microsoftonline.com/<tenant>/v2.0'],
  }),
  clientId: z.string().min(1).meta({ description: 'OAuth client ID' }),
  clientSecret: z.string().min(1).meta({ description: 'OAuth client secret' }),
  domain: z
    .string()
    .regex(/^[a-z0-9.-]+\.[a-z]{2,}$/i, 'A bare domain such as example.com')
    .transform((domain) => domain.toLowerCase())
    .meta({ description: 'Staff emails must be in this domain' }),
  emailVerifiedClaim: z.string().min(1).default('email_verified').meta({
    description:
      'Claim that says the provider verified the email. Microsoft Entra ID needs `xms_edov`.',
  }),
  allowPrivateIssuer: z.boolean().default(false).meta({
    description: 'Let Ghost fetch from a provider on a private network, such as localhost or 10.x',
  }),
}).meta({ description: 'Team SSO: staff sign in through their organization (OIDC)' });

export type AuthSso = z.output<typeof authSso>;

/** Keys only Better Auth reads go here, so a legacy config cannot carry them. */
const betterAuth = knownKeys('auth', {
  engine: z.literal('better-auth').meta({ description: engineDescription }),
  sso: authSso.optional(),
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
