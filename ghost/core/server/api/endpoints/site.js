const publicConfig = require('./utils/public-config');

/** @type {import('@tryghost/api-framework').Controller} */
const controller = {
  docName: 'site',

  read: {
    headers: {
      cacheInvalidate: false,
    },
    permissions: false,
    query() {
      return publicConfig.site;
    },
  },

  /**
   * The Admin API's `/site/`: `read` plus how staff sign in, which the
   * signed-out Admin reads to pick its client. The frontend's
   * `/members/api/site` keeps `read`.
   */
  readAdmin: {
    headers: {
      cacheInvalidate: false,
    },
    permissions: false,
    query() {
      const betterAuth = require('../../auth').isBetterAuth;
      return {
        ...publicConfig.site,
        auth: {
          engine: betterAuth ? 'better-auth' : 'legacy',
          client: betterAuth ? 'better-auth' : 'ghost',
        },
      };
    },
  },
};

module.exports = controller;
