import type { Controller, Frame } from '@tryghost/api-framework';
import errors from '@tryghost/errors';
import type { Principal } from '../../auth/principal';
import appInstallations from '../../services/app-installations';

type BrowseFrame = Frame<{ options: { context: { principal?: Principal | null } } }>;

const controller = {
  docName: 'marketplace_installations',

  // What the marketplace shows of the site's installations: each one's app and status, so it can
  // show which apps are installed. Only the app filling the marketplace slot can call it: the app
  // request gate lets no other app's token through, and the check here refuses everyone else,
  // staff included, who read the installations themselves. The check is its own, so the
  // permissions stage lists the method for the slot.
  browse: {
    headers: { cacheInvalidate: false },
    async permissions(frame: BrowseFrame) {
      const principal = frame.options.context.principal;
      if (principal?.kind !== 'app' || principal.app.slot !== 'marketplace') {
        throw new errors.NoPermissionError({
          message: 'Only the marketplace can list installations this way.',
        });
      }
    },
    query() {
      return appInstallations.service.summaries();
    },
  },
} satisfies Controller<{ browse: BrowseFrame }>;

module.exports = controller;
