const tiers = require('../../services/tiers').default;
const { builder: f, narrow } = require('../../lib/filters');
const contracts = require('./utils/serializers/output/schemas/api-contracts/content');

/** @type {import('@tryghost/api-framework').Controller} */
const controller = {
  docName: 'tiers',

  browse: {
    headers: {
      cacheInvalidate: false,
    },
    options: ['limit', 'fields', 'filter', 'order', 'debug', 'page', 'include'],
    filterTransforms: narrow(f.eq('active', true)),
    // `requirements` is not a relation of a tier. It is allowed here only so callers can ask
    // for what each tier's members must give; the input serializer reads it as whether to list
    // them.
    validation: { options: { include: { values: contracts.tiers.INCLUDES } } },
    permissions: true,
    async query(frame) {
      const page = await tiers.service.api.browse(frame.options);

      return page;
    },
  },
};

module.exports = controller;
