import { settingsResponse, siteResponse } from '@tryghost/test-data';
import { fakeAdminEndpoint, fakeEndpoint, type EndpointCapture } from './worker';

type Settings = NonNullable<Parameters<typeof settingsResponse>[0]>['settings'];

/**
 * A `browseSettings` boot override for a site behind an access code, with any other `settings`.
 * Also answers the sign-in Admin sends the site as it starts.
 */
export function privateSiteBoot(settings: Settings = {}) {
  fakeEndpoint('POST', `${String(siteResponse().site.url)}private/`, {});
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
 * the requests fail.
 */
export function fakePrivateSiteGrant(grant: string | null): EndpointCapture {
  if (grant === null) {
    return fakeAdminEndpoint(
      'GET',
      '/settings/private_site_grants/',
      { errors: [{ message: 'Internal server error' }] },
      { status: 500 },
    );
  }
  return fakeAdminEndpoint('GET', '/settings/private_site_grants/', () => ({
    private_site_grants: [{ grant, expires_at: new Date(Date.now() + 60_000).toISOString() }],
  }));
}
