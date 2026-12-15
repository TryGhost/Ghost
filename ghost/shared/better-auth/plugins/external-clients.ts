/**
 * PROTOTYPE (`oauthExternalClients` labs flag). Not production code: see
 * `clients/admin/src/oauth-consent-prototype/README.md` for what would have to change.
 *
 * External OAuth clients (the Ghost CLI, AI connectors) connect as a staff user through the
 * provider's authorization code flow and Admin's consent screen. This plugin adds what the
 * provider doesn't have: the consent screen's details, the connected-apps list and revoke, a
 * demo "Ghost CLI" client, and token validation for the Admin API.
 */
import { getCurrentAdapter } from '@better-auth/core/context';
import type { BetterAuthPlugin } from 'better-auth';
import { APIError, createAuthEndpoint, isAPIError, sessionMiddleware } from 'better-auth/api';
import { getOAuthProviderApi, type OAuthOptions, type Scope } from '@better-auth/oauth-provider';
import { z } from 'zod';
import { APP_CLIENT_PREFIX } from './app-clients';
import { findStaffSession, isUsableStaffSession } from './apps';
import { describeExternalScopes, EXTERNAL_CLIENT_SCOPES } from '../external-client-scopes';

export const EXTERNAL_CLIENT_ROUTES = {
  consentDetails: '/external-clients/consent-details',
  connections: '/external-clients/connections',
  revoke: '/external-clients/revoke',
} as const;

/** The demo client a fresh site gets, acting as the `ghst` CLI. */
export const DEMO_CLI_CLIENT_ID = 'ghost-cli';

/** A finer scope is grantable when its base permission is */
const FINER_SCOPE_BASES: Record<string, string> = {
  'post:read_stats': 'post:read',
  'post:export': 'post:browse',
  'post:bulk_destroy': 'post:destroy',
};

export type StaffAccess = {
  /** The `object_type:action` keys the user's roles grant */
  granted: ReadonlySet<string>;
  roles: readonly string[];
};

export type ExternalClientsDeps = {
  /** The flag at boot; off, every endpoint here answers 404 and nothing is seeded */
  enabled: boolean;
  /** An active staff user's grants and roles, or null */
  staffAccess(userId: string): Promise<StaffAccess | null>;
};

export type ValidatedExternalToken = {
  clientId: string;
  userId: string;
  /** The token's scopes that the user's consent still covers */
  scopes: string[];
  session: { id: string; expiresAt: Date; origin: string | null };
};

/** Any client Ghost Apps doesn't own is an external client. */
export const isExternalClientId = (clientId: string) => !clientId.startsWith(APP_CLIENT_PREFIX);

const isSiteAdmin = (access: StaffAccess) =>
  access.roles.includes('Owner') || access.roles.includes('Administrator');

function grantable(access: StaffAccess, scope: string): boolean {
  return access.granted.has(scope) || access.granted.has(FINER_SCOPE_BASES[scope] ?? '');
}

const asArray = (value: unknown): string[] => {
  if (Array.isArray(value)) {
    return value.map(String);
  }
  if (typeof value === 'string') {
    try {
      const parsed: unknown = JSON.parse(value);
      return Array.isArray(parsed) ? parsed.map(String) : value.split(' ').filter(Boolean);
    } catch {
      return value.split(' ').filter(Boolean);
    }
  }
  return [];
};

type ClientRow = {
  clientId: string;
  name?: string | null;
  icon?: string | null;
  uri?: string | null;
  redirectUris?: unknown;
  disabled?: boolean | null;
  userId?: string | null;
  createdAt?: Date | string | null;
};

type ConsentRow = {
  id: string;
  clientId: string;
  userId: string;
  scopes: unknown;
  createdAt: Date | string;
  updatedAt: Date | string;
};

const originOf = (url: string | null | undefined) => {
  try {
    return url ? new URL(url).origin : null;
  } catch {
    return null;
  }
};

/**
 * A client as the consent screen shows it. A metadata-document client is named by its own
 * domain, so the screen shows that domain; only a logo on that domain is shown, so a document
 * can't make Admin load an image from anywhere else.
 */
const clientView = (client: ClientRow) => {
  const metadataOrigin = client.clientId === DEMO_CLI_CLIENT_ID ? null : originOf(client.clientId);
  const icon = metadataOrigin && originOf(client.icon) === metadataOrigin ? client.icon! : null;
  return {
    id: client.clientId,
    name: client.name ?? client.clientId,
    icon: metadataOrigin ? icon : (client.icon ?? null),
    uri: client.uri ?? null,
    redirect_uris: asArray(client.redirectUris),
    // `first_party`: shipped with Ghost; `metadata_document`: identified by its metadata URL
    source: metadataOrigin ? ('metadata_document' as const) : ('first_party' as const),
    // Where its metadata document is served, which vouches for its name
    metadata_host: metadataOrigin ? new URL(metadataOrigin).host : null,
  };
};

// Writing "last used" on every call would cost a write per request
const LAST_USED_RESOLUTION_MS = 60_000;

export const ghostExternalClients = (
  providerOptions: OAuthOptions<Scope[]> | null,
  deps: ExternalClientsDeps,
) => {
  const requireEnabled = () => {
    if (!deps.enabled || !providerOptions) {
      throw new APIError('NOT_FOUND');
    }
    return providerOptions;
  };

  return {
    id: 'ghost-external-clients',

    async init(ctx) {
      if (!deps.enabled || !providerOptions) {
        return;
      }
      try {
        await seedDemoClient(ctx.adapter);
      } catch (err) {
        ctx.logger.error('Failed to seed the demo OAuth client', err);
      }
    },

    endpoints: {
      /** What Admin's consent screen shows: the client, and each scope with whether the user can grant it */
      externalClientConsentDetails: createAuthEndpoint(
        EXTERNAL_CLIENT_ROUTES.consentDetails,
        {
          method: 'GET',
          use: [sessionMiddleware],
          query: z.object({ client_id: z.string(), scope: z.string().optional() }),
        },
        async (ctx) => {
          requireEnabled();
          const adapter = await getCurrentAdapter(ctx.context.adapter);
          const client = await adapter.findOne<ClientRow>({
            model: 'oauthClient',
            where: [{ field: 'clientId', value: ctx.query.client_id }],
          });
          if (!client || client.disabled || !isExternalClientId(client.clientId)) {
            throw new APIError('NOT_FOUND', { message: 'Unknown client' });
          }
          const access = await deps.staffAccess(ctx.context.session.user.id);
          if (!access) {
            throw new APIError('FORBIDDEN');
          }
          const requested = (ctx.query.scope ?? '').split(' ').filter(Boolean);
          const known = requested.filter((scope) => EXTERNAL_CLIENT_SCOPES.includes(scope));
          const previous = await adapter.findOne<ConsentRow>({
            model: 'oauthConsent',
            where: [
              { field: 'clientId', value: client.clientId },
              { field: 'userId', value: ctx.context.session.user.id },
            ],
          });
          return ctx.json({
            client: clientView(client),
            role: access.roles[0] ?? null,
            scopes: describeExternalScopes(known).map((group) => ({
              ...group,
              scopes: group.scopes.map((each) => ({
                ...each,
                grantable: grantable(access, each.scope),
              })),
            })),
            unknown_scopes: requested.filter((scope) => !known.includes(scope)),
            previously_granted: previous ? asArray(previous.scopes) : null,
          });
        },
      ),

      /** The user's connected external clients, or with `all=true` every user's, for Administrators */
      externalClientConnections: createAuthEndpoint(
        EXTERNAL_CLIENT_ROUTES.connections,
        {
          method: 'GET',
          use: [sessionMiddleware],
          query: z.object({ all: z.enum(['true', 'false']).optional() }),
        },
        async (ctx) => {
          requireEnabled();
          const userId = ctx.context.session.user.id;
          const access = await deps.staffAccess(userId);
          if (!access) {
            throw new APIError('FORBIDDEN');
          }
          const all = ctx.query.all === 'true';
          if (all && !isSiteAdmin(access)) {
            throw new APIError('FORBIDDEN');
          }
          const adapter = await getCurrentAdapter(ctx.context.adapter);
          const consents = (
            await adapter.findMany<ConsentRow>({
              model: 'oauthConsent',
              where: all ? [] : [{ field: 'userId', value: userId }],
            })
          ).filter((consent) => isExternalClientId(consent.clientId));
          const clientIds = [...new Set(consents.map((consent) => consent.clientId))];
          const userIds = [...new Set(consents.map((consent) => consent.userId))];
          const [clients, users] = await Promise.all([
            clientIds.length
              ? adapter.findMany<ClientRow>({
                  model: 'oauthClient',
                  where: [{ field: 'clientId', operator: 'in', value: clientIds }],
                })
              : [],
            userIds.length
              ? adapter.findMany<{ id: string; name: string; email: string }>({
                  model: 'user',
                  where: [{ field: 'id', operator: 'in', value: userIds }],
                })
              : [],
          ]);
          const connections = consents.map((consent) => {
            const client = clients.find((each) => each.clientId === consent.clientId);
            const user = users.find((each) => each.id === consent.userId);
            const scopes = asArray(consent.scopes);
            return {
              client: client
                ? clientView(client)
                : { id: consent.clientId, name: consent.clientId },
              user: user ? { id: user.id, name: user.name, email: user.email } : null,
              scopes,
              scope_groups: describeExternalScopes(scopes),
              connected_at: new Date(consent.createdAt).toISOString(),
              last_used_at: new Date(consent.updatedAt).toISOString(),
            };
          });
          connections.sort((a, b) => b.last_used_at.localeCompare(a.last_used_at));
          return ctx.json({ connections });
        },
      ),

      /** Disconnects a client: its consent and every token it holds for the user */
      externalClientRevoke: createAuthEndpoint(
        EXTERNAL_CLIENT_ROUTES.revoke,
        {
          method: 'POST',
          use: [sessionMiddleware],
          body: z.object({ client_id: z.string(), user_id: z.string().optional() }),
        },
        async (ctx) => {
          requireEnabled();
          const ownId = ctx.context.session.user.id;
          const userId = ctx.body.user_id ?? ownId;
          if (userId !== ownId) {
            const access = await deps.staffAccess(ownId);
            if (!access || !isSiteAdmin(access)) {
              throw new APIError('FORBIDDEN');
            }
          }
          if (!isExternalClientId(ctx.body.client_id)) {
            throw new APIError('BAD_REQUEST', { message: 'Not an external client' });
          }
          const adapter = await getCurrentAdapter(ctx.context.adapter);
          const where = [
            { field: 'clientId', value: ctx.body.client_id },
            { field: 'userId', value: userId },
          ];
          await adapter.deleteMany({ model: 'oauthAccessToken', where });
          await adapter.deleteMany({ model: 'oauthRefreshToken', where });
          await adapter.deleteMany({ model: 'oauthConsent', where });
          return ctx.json({ revoked: true });
        },
      ),

      /** Who an external client's token acts for, or null. Re-checks consent and session each call. */
      validateExternalClientToken: createAuthEndpoint.serverOnly(
        { method: 'POST', body: z.object({ token: z.string() }) },
        async (ctx) => {
          if (!deps.enabled || !providerOptions) {
            return ctx.json({ token: null });
          }
          const provider = getOAuthProviderApi(ctx, providerOptions);
          let payload;
          try {
            payload = await provider.validateAccessToken(ctx.body.token);
          } catch (err) {
            if (isAPIError(err)) {
              return ctx.json({ token: null });
            }
            throw err;
          }
          const parsed = externalTokenPayloadSchema.safeParse(payload);
          if (!parsed.success || !isExternalClientId(parsed.data.client_id)) {
            return ctx.json({ token: null });
          }
          const { client_id: clientId, sub: userId, sid: sessionId, scope } = parsed.data;
          const client = await provider.getClient(clientId);
          const session = await findStaffSession(ctx, sessionId);
          if (!client || client.disabled || !isUsableStaffSession(session, userId)) {
            return ctx.json({ token: null });
          }
          const adapter = await getCurrentAdapter(ctx.context.adapter);
          const consent = await adapter.findOne<ConsentRow>({
            model: 'oauthConsent',
            where: [
              { field: 'clientId', value: clientId },
              { field: 'userId', value: userId },
            ],
          });
          if (!consent) {
            return ctx.json({ token: null });
          }
          const consented = new Set(asArray(consent.scopes));
          const scopes = (scope ?? '').split(' ').filter((each) => consented.has(each));
          if (Date.now() - new Date(consent.updatedAt).getTime() > LAST_USED_RESOLUTION_MS) {
            await adapter
              .update({
                model: 'oauthConsent',
                where: [{ field: 'id', value: consent.id }],
                update: { updatedAt: new Date() },
              })
              .catch((err: unknown) => ctx.context.logger.error('Failed to record last use', err));
          }
          const validated: ValidatedExternalToken = {
            clientId,
            userId,
            scopes,
            session: {
              id: session.id,
              expiresAt: session.expiresAt,
              origin: session.origin ?? null,
            },
          };
          return ctx.json({ token: validated });
        },
      ),
    },
  } satisfies BetterAuthPlugin;
};

const externalTokenPayloadSchema = z.object({
  active: z.literal(true),
  client_id: z.string(),
  sub: z.string(),
  sid: z.string(),
  scope: z.string().optional(),
});

type Adapter = Awaited<ReturnType<typeof getCurrentAdapter>>;

/** A public, native client with a loopback redirect, as the `ghst` CLI would register (RFC 8252). */
async function seedDemoClient(adapter: Adapter) {
  const wanted = {
    clientId: DEMO_CLI_CLIENT_ID,
    name: 'Ghost CLI',
    uri: 'https://github.com/TryGhost',
    icon: null,
    disabled: false,
    skipConsent: false,
    enableEndSession: false,
    scopes: [...EXTERNAL_CLIENT_SCOPES],
    clientCredentialsScopes: [] as string[],
    // Any port: the provider matches loopback redirects for native clients ignoring the port
    redirectUris: ['http://127.0.0.1/callback'],
    grantTypes: ['authorization_code'],
    responseTypes: ['code'],
    tokenEndpointAuthMethod: 'none',
    applicationType: 'native',
    requirePKCE: true,
    dpopBoundAccessTokens: false,
  };
  const where = [{ field: 'clientId', value: DEMO_CLI_CLIENT_ID }];
  const current = await adapter.findOne({ model: 'oauthClient', where });
  const now = new Date();
  if (current) {
    await adapter.update({ model: 'oauthClient', where, update: { ...wanted, updatedAt: now } });
  } else {
    await adapter.create({
      model: 'oauthClient',
      data: { ...wanted, createdAt: now, updatedAt: now },
    });
  }
}
