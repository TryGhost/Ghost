const tpl = require('@tryghost/tpl');
const errors = require('@tryghost/errors');
const models = require('../../models');
const { restrictAdminApiQueryOptions } = require('./utils/api-filter-utils');
const { tags } = require('./utils/serializers/output/schemas/api-contracts/admin');

// The fields of a tag write the permission check reads
const UNSAFE_ATTRS = ['codeinjection_head', 'codeinjection_foot'];

const messages = {
  tagNotFound: 'Tag not found.',
};

/** @type {import('@tryghost/api-framework').Controller} */
const controller = {
  docName: 'tags',

  browse: {
    headers: {
      cacheInvalidate: false,
    },
    options: ['include', 'filter', 'fields', 'limit', 'order', 'page', 'debug'],
    validation: {
      options: {
        include: {
          values: tags.INCLUDES,
        },
      },
    },
    permissions: true,
    query(frame) {
      return models.Tag.findPage(restrictAdminApiQueryOptions(frame.options));
    },
  },

  read: {
    headers: {
      cacheInvalidate: false,
    },
    options: ['include', 'filter', 'fields', 'debug'],
    data: ['id', 'slug', 'visibility'],
    validation: {
      options: {
        include: {
          values: tags.INCLUDES,
        },
      },
    },
    permissions: true,
    async query(frame) {
      const model = await models.Tag.findOne(
        frame.data,
        restrictAdminApiQueryOptions(frame.options),
      );
      if (!model) {
        throw new errors.NotFoundError({
          message: tpl(messages.tagNotFound),
        });
      }

      return model;
    },
  },

  add: {
    statusCode: 201,
    headers: {
      cacheInvalidate: true,
    },
    options: ['include'],
    validation: {
      options: {
        include: {
          values: tags.INCLUDES,
        },
      },
    },
    permissions: {
      unsafeAttrs: UNSAFE_ATTRS,
    },
    query(frame) {
      return models.Tag.add(frame.data.tags[0], frame.options);
    },
  },

  edit: {
    headers: {
      cacheInvalidate: false,
    },
    options: ['id', 'include'],
    validation: {
      options: {
        include: {
          values: tags.INCLUDES,
        },
        id: {
          required: true,
        },
      },
    },
    permissions: {
      unsafeAttrs: UNSAFE_ATTRS,
    },
    async query(frame) {
      const model = await models.Tag.edit(frame.data.tags[0], frame.options);
      if (!model) {
        throw new errors.NotFoundError({
          message: tpl(messages.tagNotFound),
        });
      }

      if (model.wasChanged()) {
        frame.setHeader('X-Cache-Invalidate', '/*');
      }

      return model;
    },
  },

  destroy: {
    statusCode: 204,
    headers: {
      cacheInvalidate: true,
    },
    options: ['id'],
    validation: {
      options: {
        include: {
          values: tags.INCLUDES,
        },
        id: {
          required: true,
        },
      },
    },
    permissions: true,
    query(frame) {
      return models.Tag.destroy({ ...frame.options, require: true });
    },
  },
};

module.exports = controller;
