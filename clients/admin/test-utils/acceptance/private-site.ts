import { settingsResponse } from '@tryghost/test-data';
import { fakeAdminEndpoint, type EndpointCapture } from './worker';

type Settings = NonNullable<Parameters<typeof settingsResponse>[0]>['settings'];

/** A `browseSettings` boot override for a site behind an access code, with any other `settings`. */
export function privateSiteBoot(settings: Settings = {}) {
  return {
    browseSettings: {
      response: settingsResponse({
        settings: { is_private: true, password: 'fake-123', ...settings },
      }),
    },
  };
}

/**
 * Answers Admin's requests for private site grants with `grant`, good for a minute. With `null`,
 * answers with the 404 of a Ghost version that gives no grants.
 */
export function fakePrivateSiteGrant(grant: string | null = 'grant-1'): EndpointCapture {
  if (grant === null) {
    return fakeAdminEndpoint(
      'GET',
      '/settings/private_site_grants/',
      { errors: [{ message: 'Resource not found' }] },
      { status: 404 },
    );
  }
  return fakeAdminEndpoint('GET', '/settings/private_site_grants/', () => ({
    private_site_grants: [{ grant, expires_at: new Date(Date.now() + 60_000).toISOString() }],
  }));
}
