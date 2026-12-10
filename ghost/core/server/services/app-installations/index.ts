import { z } from 'zod';
import type { AppSlot } from '@tryghost/app-contracts';
import errors from '@tryghost/errors';
import { defineService } from '#support/service';
import type { SiteDependencies } from '../../../site-dependencies';
import config from '../../../shared/config';
import urlUtils from '../../../shared/url-utils';
import { ActionLog } from '../../lib/action-log/action-log';
import { recordAppInstallationChanges } from '../../lib/action-log/app-installations';
import { createAppFetcher } from './fetch-from-app';
import { createIconFetcher } from './fetch-icon';
import { createIdentityChecker, readTrustedOrigins } from './identity-check';
import { createManifestLoader } from './load-manifest';
import { AppInstallationsService } from './service';

export type { InstallationAccess, InstallationSummary } from './app-installations-repository';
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
 * - `slots.<slot>.manifestUrl` names the app that fills each system slot, such as
 *   `marketplace`. A slot without one is empty.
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

/** A system slot's config: the manifest URL of the app that fills it, if any. */
const SlotConfig = z.object({
  manifestUrl: z
    .string()
    .refine((url) => URL.canParse(url), { message: 'Expected a URL' })
    .nullable()
    .default(null),
});

const AppsConfig = z.object({
  slots: z
    .object({ marketplace: SlotConfig.default({ manifestUrl: null }) } satisfies Record<
      AppSlot,
      unknown
    >)
    .default({ marketplace: { manifestUrl: null } }),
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
    const { knex } = require('../../data/db');
    const externalRequest = require('../../lib/request-external');
    const auth = require('../../auth');

    const fetchFromApp = createAppFetcher({
      request: externalRequest,
      getLocalhostAlias: localhostAlias,
    });
    // Read per use, not once at boot: it's config, which tests change.
    const getManifestRules = () => ({
      ghostUrls: [urlUtils.urlFor('home', true), urlUtils.urlFor('admin', true)],
      allowLocalhost: isDevelopment(),
    });

    return new AppInstallationsService({
      knex,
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
      // Read per use, not once at boot: it's config, which tests change.
      getSlotManifestUrl: (slot) => appsConfig().slots[slot].manifestUrl,
    });
  },
);
