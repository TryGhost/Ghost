import { z } from 'zod';
import errors from '@tryghost/errors';
import { isValidAppId, parseManifestUrl } from '@tryghost/app-contracts/manifest';
import ghostVersion from '@tryghost/version';
import { defineService } from '#support/service';
import type { SiteDependencies } from '../../../site-dependencies';
import config from '../../../shared/config';
import { marketplace } from '../../../shared/config/schema/apps';
import { isStrict } from '../../../shared/config/validated';
import urlUtils from '../../../shared/url-utils';
import { ActionLog } from '../../lib/action-log/action-log';
import { recordAppInstallationChanges } from '../../lib/action-log/app-installations';
import { createAppFetcher } from './fetch-from-app';
import { createIconFetcher } from './fetch-icon';
import { createIdentityChecker, readTrustedOrigins } from './identity-check';
import { createManifestLoader } from './load-manifest';
import { AppInstallationsService } from './service';

export type { InstallationAccess } from './app-installations-repository';
export type { Installation, InstallationWithHistory } from './codec';
export type { AppInstallation } from './serializers';
export type { AppInstallationPreview, AppSession, AppSessionToken } from './service';

/**
 * The apps slice of config, parsed here as the config guide asks of a feature's keys.
 *
 * - `localhostAlias` is set when Ghost runs in a container in development, where
 *   `localhost` is the container rather than the developer's machine. Ignored anywhere
 *   else.
 * - `trustedOrigins` lists the origins the site trusts to skip the challenge. It's read at
 *   boot, so an entry that isn't an origin stops Ghost starting instead of failing every
 *   app.
 */
/** A config entry as an error shows it, which is logged, so without a URL's credentials. */
function shown(entry: unknown): string {
  if (typeof entry !== 'string') {
    return JSON.stringify(entry);
  }
  const url = URL.parse(entry);
  if (!url) {
    // One the URL parser refuses can still start with credentials, up to an `@`.
    return JSON.stringify(entry.replace(/^([^/?#]*\/\/)?[^/?#]*@/, '$1'));
  }
  if (url.username || url.password) {
    url.username = '';
    url.password = '';
    return JSON.stringify(url.href);
  }
  return JSON.stringify(entry);
}

// Read per use so configuration changes apply to both provisioning and session checks.
function getManifestRules() {
  return {
    ghostUrls: [urlUtils.urlFor('home', true), urlUtils.urlFor('admin', true)],
    allowLocalhost: isDevelopment(),
    ghostVersion: ghostVersion.safe,
  };
}

// A lenient config load can leave raw input. Apply the same rules as the manifest loader.
const MarketplaceConfig = marketplace
  .refine((value) => isValidAppId(value.appId))
  .transform((value, ctx) => {
    const address = parseManifestUrl(value.manifestUrl, getManifestRules());
    if (!address.success) {
      ctx.addIssue({ code: 'custom', message: address.error });
      return z.NEVER;
    }
    return { ...value, manifestUrl: address.manifestUrl };
  });

const ProviderApps = z
  .object({
    marketplace: MarketplaceConfig.or(z.literal(false).transform(() => undefined)).optional(),
  })
  .optional();

// A lenient config load can leave raw input here. Never provision from it.
// Report once at boot, even when Apps is off, without logging the supplied values.
function readMarketplace(logging?: SiteDependencies['logging']) {
  const parsed = ProviderApps.safeParse(config.get('apps')?.providerApps);
  if (parsed.success) {
    return parsed.data?.marketplace;
  }
  const error = new errors.InternalServerError({
    message: 'Invalid apps:providerApps:marketplace configuration. Marketplace is disabled.',
    code: 'APP_CONFIG_INVALID',
  });
  if (isStrict(config.get('env'))) {
    throw error;
  }
  logging?.error(error);
  return undefined;
}

const AppsConfig = z.object({
  localhostAlias: z.string().min(1).nullable().default(null),
  trustedOrigins: z
    .unknown()
    .default([])
    .transform((entries, ctx) => {
      const read = readTrustedOrigins(entries);
      if (!read.success) {
        ctx.addIssue({
          code: 'custom',
          message: `Expected a list of origins, such as https://app.example.com, not ${shown(read.entry)}`,
        });
        return z.NEVER;
      }
      return read.origins;
    }),
});

function appsConfig() {
  const parsed = AppsConfig.safeParse(config.get('apps') ?? {});
  if (!parsed.success) {
    throw new errors.InternalServerError({
      message: 'The apps config is not valid.',
      code: 'APP_CONFIG_INVALID',
      context: z.prettifyError(parsed.error),
    });
  }
  return parsed.data;
}

// Localhost manifest URLs, and the alias they are fetched through, are for development only.
const isDevelopment = () => config.get('env') === 'development';

function localhostAlias(): string | null {
  if (!isDevelopment()) {
    return null;
  }
  return appsConfig().localhostAlias;
}

// Constructed by init() at boot, not at import: knex is only available once the DB has connected.
export default defineService(
  'App Installations',
  ({ logging }: Pick<SiteDependencies, 'logging'>) => {
    // Checked now, so a mistake in it is found at boot. It's still read per use, as tests
    // change config.
    appsConfig();
    readMarketplace(logging);
    const { knex } = require('../../data/db');
    const externalRequest = require('../../lib/request-external');
    const auth = require('../../auth');

    const fetchFromApp = createAppFetcher({
      request: externalRequest,
      getLocalhostAlias: localhostAlias,
    });
    return new AppInstallationsService({
      knex,
      getMarketplace: () => readMarketplace(),
      // Each change is logged as a staff action inside the command that made it.
      onAppInstallationUpdated: recordAppInstallationChanges(new ActionLog()),
      loadManifest: createManifestLoader({ fetchFromApp, logging, getManifestRules }),
      identity: createIdentityChecker({
        fetchFromApp,
        logging,
        // Read per check, not once at boot: it's config, which tests change.
        getTrustConfig: () => ({
          trustedOrigins: appsConfig().trustedOrigins,
          trustLoopback: isDevelopment(),
        }),
        getManifestRules,
      }),
      fetchIcon: createIconFetcher({ fetchFromApp, logging }),
      // Better Auth's OAuth provider issues app tokens; it says whether it can on this site
      appTokens: auth.appTokens,
      logging,
    });
  },
);
