/**
 * PROTOTYPE (oauthExternalClients). How external clients that Ghost doesn't ship are identified:
 * Client ID Metadata Documents (CIMD), not dynamic registration. A client's `client_id` is an
 * HTTPS URL serving its metadata, so its name comes from its own domain and nobody can create
 * client rows on the site. Its redirect URIs may be loopback, as a CLI's are.
 */
import { createCimdClientDiscovery } from '@better-auth/cimd';
import { fetchClientMetadataResource } from '@better-auth/cimd/node';
import type { ClientDiscovery, ClientMetadataResourceFetch } from '@better-auth/oauth-provider';

let transport: ClientMetadataResourceFetch = fetchClientMetadataResource;

/**
 * Tests only: replaces the fetch transport, so a test can serve a document for a public-looking
 * `client_id` without the network. `null` restores the plugin's pinned, redirect-refusing fetch,
 * which accepts only public HTTPS hosts.
 */
export function setClientMetadataFetchForTests(fetch: ClientMetadataResourceFetch | null) {
  transport = fetch ?? fetchClientMetadataResource;
}

export function cimdDiscovery(): ClientDiscovery {
  return createCimdClientDiscovery({
    fetchClientMetadataResource: (input, init) => transport(input, init),
    metadataProfile: 'mcp-2026-07-28',
  });
}
