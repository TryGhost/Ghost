import { getCurrentAdapter } from '@better-auth/core/context';
import type { oauthProvider } from '@better-auth/oauth-provider';
import type { AuthContext, Where } from 'better-auth';
import { z } from 'zod';
import { DbJson } from '#support/database';

type Adapter = Awaited<ReturnType<typeof getCurrentAdapter>>;

/** The OAuth provider plugin's id. */
const APP_PROVIDER_ID = 'oauth-provider' satisfies ReturnType<typeof oauthProvider>['id'];

/**
 * The grant the user client lists, and that the tokens Ghost issues are labelled with. No
 * endpoint serves it, so the client is shut out of every provider endpoint: an empty
 * grant list would mean `authorization_code`.
 */
export const APP_SESSION_GRANT = 'urn:ghost:params:oauth:grant-type:app-session';

// Every client Ghost keeps for an installation starts with this
export const APP_CLIENT_PREFIX = 'ghost-app-';

/** What the user client of an installation is kept in step with. */
export const appClientInstallationSchema = z.object({
  installationId: z.string(),
  active: z.boolean(),
  scopes: z.array(z.string()).readonly(),
  /** The installation's session revision: a new one ends the sessions the tokens are for */
  sessionRevision: z.number().int().nonnegative(),
});

export type AppClientInstallation = z.infer<typeof appClientInstallationSchema>;

/**
 * Which installation an app client belongs to, and which of its clients it is, as the client's
 * metadata records it. Each installation has one client of each kind; only the user client
 * exists so far.
 */
const appClientMetadataSchema = z.object({
  ghost_app_installation_id: z.string(),
  ghost_app_client: z.enum(['user']),
  // The session revision the client's tokens were issued at; a client written before it was
  // recorded has none
  ghost_app_session_revision: z.number().int().nonnegative().optional(),
});

// The provider hands metadata back as stored, JSON text, or decoded
const storedAppClientMetadataSchema = z.union([
  DbJson(appClientMetadataSchema, { message: "The app client's metadata is not JSON." }),
  appClientMetadataSchema,
]);

export type AppClientOwner = {
  installationId: string;
  kind: z.infer<typeof appClientMetadataSchema>['ghost_app_client'];
};

/**
 * The client's id. Lowercase, since MySQL compares client ids case-insensitively; installation
 * ids are lowercase ObjectIds.
 */
export function appClientId({ installationId, kind }: AppClientOwner): string {
  return `${APP_CLIENT_PREFIX}${kind}-${installationId.toLowerCase()}`;
}

function appClientMetadata(
  { installationId, kind }: AppClientOwner,
  sessionRevision: number,
): z.infer<typeof appClientMetadataSchema> {
  return {
    ghost_app_installation_id: installationId,
    ghost_app_client: kind,
    ghost_app_session_revision: sessionRevision,
  };
}

/**
 * The owner of a client row, read from its metadata, or null for a client that isn't an app's.
 * Its id must also be the one Ghost gives that owner's client.
 */
export function appClientOwnerOf(client: {
  clientId: string;
  metadata?: unknown;
}): AppClientOwner | null {
  const parsed = storedAppClientMetadataSchema.safeParse(client.metadata);
  if (!parsed.success) {
    return null;
  }
  const owner: AppClientOwner = {
    installationId: parsed.data.ghost_app_installation_id,
    kind: parsed.data.ghost_app_client,
  };
  return appClientId(owner) === client.clientId ? owner : null;
}

/**
 * The user client row Ghost keeps for an installation, in the provider's model. Its metadata
 * names the installation by its id in lowercase, as stored, however the caller wrote it.
 */
export function appUserClient({
  installationId,
  active,
  scopes,
  sessionRevision,
}: AppClientInstallation) {
  const owner: AppClientOwner = { installationId: installationId.toLowerCase(), kind: 'user' };
  return {
    clientId: appClientId(owner),
    disabled: !active,
    skipConsent: true,
    enableEndSession: false,
    scopes: [...scopes],
    clientCredentialsScopes: [] as string[],
    redirectUris: [] as string[],
    grantTypes: [APP_SESSION_GRANT],
    responseTypes: [] as string[],
    tokenEndpointAuthMethod: 'none',
    applicationType: 'web',
    requirePKCE: true,
    dpopBoundAccessTokens: false,
    metadata: appClientMetadata(owner, sessionRevision),
  };
}

const differs = (current: Record<string, unknown>, wanted: Record<string, unknown>) =>
  Object.entries(wanted).some(
    ([field, value]) => JSON.stringify(current[field] ?? null) !== JSON.stringify(value ?? null),
  );

/** The session revision a client row records, or null if it records none. */
function sessionRevisionOf(client: Record<string, unknown>): number | null {
  const parsed = storedAppClientMetadataSchema.safeParse(client.metadata);
  return parsed.success ? (parsed.data.ghost_app_session_revision ?? null) : null;
}

/**
 * Makes an installation's user client match it: unowned, shut out of every provider endpoint,
 * disabled unless the installation is active. Safe to repeat. An inactive installation's tokens
 * are deleted, and so are those of a client enabled again, so none issued while it was disabled
 * comes back, and those of a client whose session revision moved on, as their sessions have
 * ended. They are deleted before the client is written, so a failed delete leaves it as it was
 * and the next run deletes them again. A run that finds a newer session revision recorded than
 * the one it read keeps it, so it ends no session started since. The read and the write aren't
 * atomic, so two runs that overlap can still land out of order.
 */
export async function reconcileAppUserClient(
  adapter: Adapter,
  installation: AppClientInstallation,
): Promise<void> {
  const where = [{ field: 'clientId', value: appUserClient(installation).clientId }];
  const deleteTokens = () => adapter.deleteMany({ model: 'oauthAccessToken', where });
  const write = async () => {
    // Unparsed: any row that differs from the wanted one is overwritten
    const current = await adapter.findOne<Record<string, unknown>>({ model: 'oauthClient', where });
    if (!current) {
      const now = new Date();
      await adapter.create({
        model: 'oauthClient',
        data: { ...appUserClient(installation), createdAt: now, updatedAt: now },
      });
      return;
    }
    const recorded = sessionRevisionOf(current);
    const sessionsEnded = recorded === null || installation.sessionRevision > recorded;
    const wanted = appUserClient({
      ...installation,
      sessionRevision: sessionsEnded ? installation.sessionRevision : recorded,
    });
    if (differs(current, wanted)) {
      // Anything but false counts as disabled, so the tokens are deleted before enabling
      const wasDisabled = current.disabled !== false;
      if ((wasDisabled && !wanted.disabled) || sessionsEnded) {
        await deleteTokens();
      }
      await adapter.update({
        model: 'oauthClient',
        where,
        update: { ...wanted, updatedAt: new Date() },
      });
    }
  };
  try {
    await write();
  } catch (err) {
    // Two runs that both found no row: the second insert loses, and updates instead
    await write().catch(() => {
      throw err;
    });
  }
  if (!installation.active) {
    await deleteTokens();
  }
}

/**
 * Deletes app tokens: a user's across every app, or every app's. Through the adapter, so it
 * reaches them wherever they're stored; does nothing unless the provider is registered.
 *
 * Runs inside security events after their sessions are gone, and validation refuses a token
 * without its session anyway, so a failed delete is logged rather than failing the event.
 */
export async function deleteAppTokens(
  context: Pick<AuthContext, 'adapter' | 'hasPlugin' | 'logger'>,
  of: { userId: string } | { all: true },
): Promise<void> {
  if (!context.hasPlugin(APP_PROVIDER_ID)) {
    return;
  }
  const where: Where[] = [{ field: 'clientId', operator: 'starts_with', value: APP_CLIENT_PREFIX }];
  if ('userId' in of) {
    where.push({ field: 'userId', value: of.userId });
  }
  try {
    const adapter = await getCurrentAdapter(context.adapter);
    await adapter.deleteMany({ model: 'oauthAccessToken', where });
  } catch (err) {
    context.logger.error('Failed to delete app tokens', err);
  }
}
