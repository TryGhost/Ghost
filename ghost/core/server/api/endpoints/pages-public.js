const tpl = require('@tryghost/tpl');
const errors = require('@tryghost/errors');
const pick = require('lodash/pick');
const models = require('../../models');
const labs = require('../../../shared/labs');
const { withoutPagesContentApiRestrictedFields } = require('./utils/api-filter-utils');
const { builder: f, narrow, refine } = require('../../lib/filters');
const { generateGiftKeyData, applyGiftAccess } = require('./utils/gift-link-access');
const { generateOptionsData, generateAuthData } = require('./utils/public-cache-keys');
const { pages } = require('./utils/serializers/output/schemas/api-contracts/content');

const ALLOWED_READ_FIELDS = ['id', 'slug', 'uuid'];
const pagesOnly = narrow(f.eq('type', 'page'));

const messages = {
  pageNotFound: 'Page not found.',
  missingIdentifier: 'A page id, slug or uuid is required.',
};

/** @type {import('@tryghost/api-framework').Controller} */
const controller = {
  docName: 'pages',

  browse: {
    headers: {
      cacheInvalidate: false,
    },
    options: [
      'include',
      'filter',
      'fields',
      'formats',
      'absolute_urls',
      'page',
      'limit',
      'order',
      'debug',
    ],
    filterTransforms: pagesOnly,
    validation: {
      options: {
        include: {
          values: pages.INCLUDES,
        },
        formats: {
          values: models.Post.allowedFormats,
        },
      },
    },
    permissions: true,
    query(frame) {
      const options = {
        ...frame.options,
        filter: refine(frame.options.filter, withoutPagesContentApiRestrictedFields),
      };
      return models.Post.findPage(options);
    },
  },

  read: {
    headers: {
      cacheInvalidate: false,
    },
    // The pages read has no response cache today, but the key must stay
    // paired with applyGiftAccess below: if a cache is ever added without
    // the gift dimension, a gift read would populate the anonymous key
    // with unlocked content.
    async generateCacheKeyData(frame) {
      return {
        options: generateOptionsData(frame, ['include', 'fields', 'formats', 'absolute_urls']),
        auth: generateAuthData(frame),
        // Changes what a formats=lexical request returns, see post-gating
        gatedLexical: labs.isSet('contentApiMemberReads') || undefined,
        gift: await generateGiftKeyData(frame),
        method: 'read',
        identifier: {
          id: frame.data.id,
          slug: frame.data.slug,
          uuid: frame.data.uuid,
        },
      };
    },
    options: ['include', 'fields', 'formats', 'debug', 'absolute_urls'],
    data: ALLOWED_READ_FIELDS,
    filterTransforms: pagesOnly,
    validation: {
      options: {
        include: {
          values: pages.INCLUDES,
        },
        formats: {
          values: models.Post.allowedFormats,
        },
      },
    },
    permissions: true,
    async query(frame) {
      // GET bodies bypass the framework's declared data fields. Restrict the
      // actual lookup too, before the model turns it into SQL predicates.
      const data = pick(frame.data, ALLOWED_READ_FIELDS);
      if (!Object.values(data).some(Boolean)) {
        throw new errors.BadRequestError({ message: tpl(messages.missingIdentifier) });
      }

      const options = {
        ...frame.options,
        filter: refine(frame.options.filter, withoutPagesContentApiRestrictedFields),
      };
      const model = await models.Post.findOne(data, options);
      if (!model) {
        throw new errors.NotFoundError({
          message: tpl(messages.pageNotFound),
        });
      }

      await applyGiftAccess(frame, model);

      return model;
    },
  },
};

module.exports = controller;
