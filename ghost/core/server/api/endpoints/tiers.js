const tpl = require('@tryghost/tpl');
const errors = require('@tryghost/errors');
const tiers = require('../../services/tiers').default;
const contracts = require('./utils/serializers/output/schemas/api-contracts/admin');

const messages = {
  tierNotFound: 'Tier not found.',
};

// `requirements` is not a relation of a tier. It is allowed here only so callers can ask for
// what each tier's members must give; the input serializer reads it as whether to list them.
const includes = { include: { values: contracts.tiers.INCLUDES } };

/** @type {import('@tryghost/api-framework').Controller} */
const controller = {
  docName: 'tiers',

  browse: {
    headers: {
      cacheInvalidate: false,
    },
    options: ['limit', 'fields', 'filter', 'order', 'debug', 'page', 'include'],
    validation: { options: includes },
    permissions: {
      docName: 'products',
    },
    async query(frame) {
      const page = await tiers.service.api.browse(frame.options);
      return page;
    },
  },

  read: {
    headers: {
      cacheInvalidate: false,
    },
    data: ['id'],
    options: ['include'],
    validation: { options: includes },
    permissions: {
      docName: 'products',
    },
    async query(frame) {
      const tier = await tiers.service.api.read(frame.data.id, {
        withRequirements: frame.options.withRequirements,
      });
      if (!tier) {
        throw new errors.NotFoundError({
          message: tpl(messages.tierNotFound),
        });
      }

      return tier;
    },
  },

  add: {
    statusCode: 201,
    headers: {
      cacheInvalidate: true,
    },
    options: ['include'],
    validation: {
      data: {
        name: { required: true },
      },
      options: includes,
    },
    permissions: {
      docName: 'products',
    },
    async query(frame) {
      // A requirement on every paid tier covers a new tier straight away.
      return await tiers.service.api.add(frame.data, {
        withRequirements: frame.options.withRequirements,
      });
    },
  },

  edit: {
    statusCode: 200,
    options: ['id', 'include'],
    headers: {
      cacheInvalidate: true,
    },
    validation: {
      options: {
        id: {
          required: true,
        },
        ...includes,
      },
    },
    permissions: {
      docName: 'products',
    },
    async query(frame) {
      return await tiers.service.api.edit(frame.options.id, frame.data, {
        withRequirements: frame.options.withRequirements,
      });
    },
  },
};

module.exports = controller;
