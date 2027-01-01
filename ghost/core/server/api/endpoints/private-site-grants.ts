import type { Controller } from '@tryghost/api-framework';
const privateSiteAccess = require('../../../shared/private-site-access');

const controller = {
  docName: 'private_site_grants',

  // Each call issues a new grant. A site that isn't private, or has no access code, gets none.
  read: {
    headers: { cacheInvalidate: false },
    // Whoever can read the access code in the site's settings
    permissions: { docName: 'settings', method: 'browse' },
    query() {
      const grant = privateSiteAccess.createGrant();

      if (!grant) {
        return { data: [] };
      }

      return {
        data: [{ grant: grant.grant, expires_at: new Date(grant.expiresAt).toISOString() }],
      };
    },
  },
} satisfies Controller;

module.exports = controller;
