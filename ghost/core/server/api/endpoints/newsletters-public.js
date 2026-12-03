const models = require('../../models');
const {
  withoutNewslettersContentApiRestrictedFields,
  rejectNewslettersContentApiRestrictedOrderFields,
} = require('./utils/api-filter-utils');
const { refine } = require('../../lib/filters');

/** @type {import('@tryghost/api-framework').Controller} */
const controller = {
  docName: 'newsletters',

  browse: {
    headers: {
      cacheInvalidate: false,
    },
    options: ['filter', 'fields', 'limit', 'order', 'page'],
    permissions: true,
    query(frame) {
      const options = {
        ...frame.options,
        order: rejectNewslettersContentApiRestrictedOrderFields(frame.options.order),
        filter: refine(frame.options.filter, withoutNewslettersContentApiRestrictedFields),
      };
      return models.Newsletter.findPage(options);
    },
  },
};

module.exports = controller;
