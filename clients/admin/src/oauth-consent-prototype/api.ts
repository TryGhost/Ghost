/**
 * PROTOTYPE (oauthExternalClients). Talks to Better Auth's native routes under
 * `/ghost/api/admin/auth/`, with the staff session cookie. Plain fetch, not admin-x-framework
 * hooks: the routes answer Better Auth's JSON, not the Admin API's envelope.
 */
import { useCallback, useEffect, useState } from 'react';
import { getGhostPaths } from '@tryghost/admin-x-framework/helpers';

const authUrl = (path: string) => `${getGhostPaths().apiRoot}/auth${path}`;

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  // eslint-disable-next-line no-restricted-syntax -- Better Auth's native routes answer their own JSON, not the Admin API envelope
  const response = await fetch(authUrl(path), {
    credentials: 'include',
    ...init,
    headers: { 'Content-Type': 'application/json', ...init?.headers },
  });
  const body = (await response.json().catch(() => null)) as T & {
    message?: string;
    error_description?: string;
  };
  if (!response.ok) {
    throw new Error(
      body?.error_description ?? body?.message ?? `Request failed (${response.status})`,
    );
  }
  return body;
}

export interface ExternalClient {
  id: string;
  name: string;
  icon: string | null;
  uri: string | null;
  redirect_uris: string[];
  /** `first_party`: shipped with Ghost; `metadata_document`: identified by its metadata URL */
  source: 'first_party' | 'metadata_document';
  /** Where its metadata document is served, which vouches for its name */
  metadata_host: string | null;
}

export interface ConsentScope {
  scope: string;
  wording: string;
  grantable?: boolean;
}

export interface ConsentScopeGroup {
  resource: string;
  title: string;
  scopes: ConsentScope[];
}

export interface ConsentDetails {
  client: ExternalClient;
  role: string | null;
  scopes: ConsentScopeGroup[];
  unknown_scopes: string[];
  previously_granted: string[] | null;
}

export interface Connection {
  client: Partial<ExternalClient> & { id: string; name: string };
  user: { id: string; name: string; email: string } | null;
  scopes: string[];
  scope_groups: ConsentScopeGroup[];
  connected_at: string;
  last_used_at: string;
}

export const fetchConsentDetails = (clientId: string, scope: string) =>
  call<ConsentDetails>(
    `/external-clients/consent-details?${new URLSearchParams({ client_id: clientId, scope })}`,
  );

/** The provider's consent endpoint; it answers where to send the browser next. */
export const submitConsent = (body: { accept: boolean; scope?: string; oauth_query: string }) =>
  call<{ redirect: boolean; url: string }>('/oauth2/consent', {
    method: 'POST',
    body: JSON.stringify(body),
  });

export const revokeConnection = (clientId: string, userId?: string) =>
  call<{ revoked: boolean }>('/external-clients/revoke', {
    method: 'POST',
    body: JSON.stringify({ client_id: clientId, ...(userId ? { user_id: userId } : {}) }),
  });

export function useConnections(all: boolean) {
  const [state, setState] = useState<{
    connections: Connection[] | null;
    error: string | null;
  }>({ connections: null, error: null });
  const load = useCallback(async () => {
    try {
      const { connections } = await call<{ connections: Connection[] }>(
        `/external-clients/connections?all=${all}`,
      );
      setState({ connections, error: null });
    } catch (err) {
      setState({ connections: [], error: (err as Error).message });
    }
  }, [all]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- state is set after the fetch resolves
    void load();
  }, [load]);
  return { ...state, reload: load };
}
