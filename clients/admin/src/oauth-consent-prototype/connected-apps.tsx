/**
 * PROTOTYPE (oauthExternalClients): external clients connected as a staff user, with Revoke.
 * In the staff profile (the user's own) and on `#/oauth/connections` (with every staff user's
 * for Administrators).
 */
import React, { useState } from 'react';
import { useCurrentUser } from '@tryghost/admin-x-framework/api/current-user';
import { isAdminUser, isOwnerUser } from '@tryghost/admin-x-framework/api/users';
import { useFeatureFlag } from '@tryghost/admin-x-framework/hooks';
import { Link } from '@tryghost/admin-x-framework';
import { Badge, Banner, Button, LoadingIndicator } from '@tryghost/shade/components';
import { Inline, Stack, Text } from '@tryghost/shade/primitives';
import { NotFound } from '@/shared/not-found';
import { type Connection, revokeConnection, useConnections } from './api';

const relative = (iso: string) => {
  const seconds = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (seconds < 90) {
    return 'just now';
  }
  const minutes = Math.round(seconds / 60);
  if (minutes < 90) {
    return `${minutes} minutes ago`;
  }
  const hours = Math.round(minutes / 60);
  if (hours < 36) {
    return `${hours} hours ago`;
  }
  return new Date(iso).toLocaleDateString();
};

const ConnectionRow: React.FC<{
  connection: Connection;
  showUser: boolean;
  onRevoke: () => Promise<void>;
}> = ({ connection, showUser, onRevoke }) => {
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const { client } = connection;
  return (
    <li className="border-b border-border py-4 last:border-b-0" data-testid="oauth-connection">
      <Inline align="start" gap="md" justify="between">
        <Inline align="start" gap="md">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-text-primary font-semibold text-surface-page">
            {client.name.slice(0, 1).toUpperCase()}
          </div>
          <Stack gap="xs">
            <Inline align="center" gap="xs">
              <Text weight="semibold">{client.name}</Text>
              {client.metadata_host && <Badge variant="secondary">{client.metadata_host}</Badge>}
            </Inline>
            {showUser && connection.user && (
              <Text size="sm" tone="secondary">
                Connected by {connection.user.name} ({connection.user.email})
              </Text>
            )}
            <Text size="sm" tone="tertiary">
              Connected {relative(connection.connected_at)} · Last used{' '}
              {relative(connection.last_used_at)}
            </Text>
            <button
              className="w-fit text-left text-sm text-text-secondary underline"
              type="button"
              onClick={() => setOpen(!open)}
            >
              {open ? 'Hide' : 'Show'} {connection.scopes.length} permission
              {connection.scopes.length === 1 ? '' : 's'}
            </button>
            {open && (
              <ul className="m-0 list-disc pl-5">
                {connection.scope_groups.flatMap((group) =>
                  group.scopes.map((each) => (
                    <li key={each.scope}>
                      <Text as="span" size="sm" tone="secondary">
                        <Text as="span" size="sm" weight="medium">
                          {group.title}:
                        </Text>{' '}
                        {each.wording}
                      </Text>
                    </li>
                  )),
                )}
              </ul>
            )}
          </Stack>
        </Inline>
        <Button
          data-testid="oauth-connection-revoke"
          disabled={busy}
          size="sm"
          variant="destructive"
          onClick={() => {
            setBusy(true);
            void onRevoke().finally(() => setBusy(false));
          }}
        >
          Revoke
        </Button>
      </Inline>
    </li>
  );
};

export const ConnectedApps: React.FC<{ all?: boolean; heading?: boolean }> = ({
  all = false,
  heading = true,
}) => {
  const enabled = useFeatureFlag('oauthExternalClients');
  if (!enabled) {
    return null;
  }
  return <ConnectedAppsList all={all} heading={heading} />;
};

const ConnectedAppsList: React.FC<{ all: boolean; heading: boolean }> = ({ all, heading }) => {
  const { connections, error, reload } = useConnections(all);
  const { data: user } = useCurrentUser();
  const isAdmin = user ? isOwnerUser(user) || isAdminUser(user) : false;
  return (
    <Stack data-testid="oauth-connected-apps" gap="sm">
      {heading && (
        <Inline align="center" justify="between">
          <Text as="h6" className="text-base" weight="semibold">
            Connected apps
            <Badge className="ml-2" variant="purple">
              Prototype
            </Badge>
          </Text>
          {!all && isAdmin && (
            <Link className="text-sm text-text-secondary underline" to="/oauth/connections">
              All staff
            </Link>
          )}
        </Inline>
      )}
      <Text size="sm" tone="secondary">
        Tools such as the Ghost CLI or an AI assistant that you’ve let act as you. Revoking one
        signs it out at once.
      </Text>
      {error && (
        <Banner size="md" variant="destructive">
          <Text as="p" size="sm">
            {error}
          </Text>
        </Banner>
      )}
      {connections === null ? (
        <LoadingIndicator size="md" />
      ) : connections.length === 0 ? (
        <Text size="sm" tone="tertiary">
          No apps connected.
        </Text>
      ) : (
        <ul className="m-0 list-none p-0">
          {connections.map((connection) => (
            <ConnectionRow
              key={`${connection.client.id}:${connection.user?.id}`}
              connection={connection}
              showUser={all}
              onRevoke={async () => {
                await revokeConnection(connection.client.id, all ? connection.user?.id : undefined);
                await reload();
              }}
            />
          ))}
        </ul>
      )}
    </Stack>
  );
};

/** `#/oauth/connections`: every staff user's connections for Administrators, else your own. */
const ConnectionsPage: React.FC = () => {
  const enabled = useFeatureFlag('oauthExternalClients');
  const { data: user } = useCurrentUser();
  if (!enabled) {
    return <NotFound />;
  }
  const isAdmin = user ? isOwnerUser(user) || isAdminUser(user) : false;
  return (
    <div className="mx-auto w-full max-w-3xl p-8">
      <Stack gap="lg">
        <Text as="h1" size="2xl" weight="semibold">
          {isAdmin ? 'Connected apps on this site' : 'Your connected apps'}
        </Text>
        {user && <ConnectedApps all={isAdmin} heading={false} />}
      </Stack>
    </div>
  );
};

export default ConnectionsPage;
