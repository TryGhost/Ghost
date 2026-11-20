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
   * signed-out Admin reads. The frontend's `/members/api/site` keeps `read`.
   */
  readAdmin: {
    headers: {
      cacheInvalidate: false,
    },
    permissions: false,
    async query() {
      const { getPublicAuth } = require('../../auth/public-auth');
      return {
        ...publicConfig.site,
        auth: await getPublicAuth({
          getConfig: (key) => require('../../../shared/config').get(key),
          isLabsSet: (flag) => require('../../../shared/labs').isSet(flag),
          db: require('../../data/db').knex,
        }),
      };
    },
  },
};

module.exports = controller;
