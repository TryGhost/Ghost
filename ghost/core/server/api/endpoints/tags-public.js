const tpl = require('@tryghost/tpl');
const errors = require('@tryghost/errors');
const pick = require('lodash/pick');
const omit = require('lodash/omit');
const models = require('../../models');
const tagsPublicService = require('../../services/tags-public').default;
const { withoutTagsContentApiRestrictedFields } = require('./utils/api-filter-utils');
const { refine } = require('../../lib/filters');
const { tags } = require('./utils/serializers/output/schemas/api-contracts/content');

const ALLOWED_READ_FIELDS = ['id', 'slug', 'visibility'];

const messages = {
  tagNotFound: 'Tag not found.',
  missingIdentifier: 'A tag id or slug is required.',
};

/** @type {import('@tryghost/api-framework').Controller} */
const controller = {
  docName: 'tags',

  browse: {
    headers: {
      cacheInvalidate: false,
    },
    cache: tagsPublicService.service.cache,
    // Tags read the same for every reader, so the member stays out of the key
    generateCacheKeyData(frame) {
      const { context, ...options } = frame.options;
      return { ...options, context: omit(context, ['member', 'principal']) };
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
      const options = {
        ...frame.options,
        filter: refine(frame.options.filter, withoutTagsContentApiRestrictedFields),
      };
      return models.TagPublic.findPage(options);
    },
  },

  read: {
    headers: {
      cacheInvalidate: false,
    },
    options: ['include', 'filter', 'fields', 'debug'],
    data: ALLOWED_READ_FIELDS,
    validation: {
      options: {
        include: {
          values: tags.INCLUDES,
        },
      },
    },
    permissions: true,
    async query(frame) {
      // GET bodies bypass the framework's declared data fields. Preserve the
      // public visibility constraint, but require an actual tag identifier.
      const data = pick(frame.data, ALLOWED_READ_FIELDS);
      if (![data.id, data.slug].some(Boolean)) {
        throw new errors.BadRequestError({ message: tpl(messages.missingIdentifier) });
      }

      const options = {
        ...frame.options,
        filter: refine(frame.options.filter, withoutTagsContentApiRestrictedFields),
      };
      const model = await models.TagPublic.findOne(data, options);
      if (!model) {
        throw new errors.NotFoundError({
          message: tpl(messages.tagNotFound),
        });
      }

      return model;
    },
  },
};

module.exports = controller;
