const models = require('../../models');
const labs = require('../../../shared/labs');
const tpl = require('@tryghost/tpl');
const errors = require('@tryghost/errors');
const pick = require('lodash/pick');
const postsPublicService = require('../../services/posts-public').default;
const getPostServiceInstance = require('../../services/posts/posts-service-instance');
const postsService = getPostServiceInstance();
const { withoutPostsContentApiRestrictedFields } = require('./utils/api-filter-utils');
const { builder: f, narrow, refine } = require('../../lib/filters');
const { generateGiftKeyData, applyGiftAccess } = require('./utils/gift-link-access');
const { generateOptionsData, generateAuthData } = require('./utils/public-cache-keys');
const { posts } = require('./utils/serializers/output/schemas/api-contracts/content');

const ALLOWED_READ_FIELDS = ['id', 'slug', 'uuid'];
const postsOnly = narrow(f.eq('type', 'post'));

const messages = {
  postNotFound: 'Post not found.',
  missingIdentifier: 'A post id, slug or uuid is required.',
};

/** @type {import('@tryghost/api-framework').Controller} */
const controller = {
  docName: 'posts',

  browse: {
    headers: {
      cacheInvalidate: false,
    },
    cache: postsPublicService.service.cache,
    generateCacheKeyData(frame) {
      return {
        options: generateOptionsData(frame, [
          'include',
          'filter',
          'fields',
          'formats',
          'limit',
          'order',
          'page',
          'absolute_urls',
          'collection',
        ]),
        skipPagination: frame.options?.skipPagination === true,
        auth: generateAuthData(frame),
        // Changes what a formats=lexical request returns, see post-gating
        gatedLexical: labs.isSet('contentApiMemberReads') || undefined,
        method: 'browse',
      };
    },
    options: [
      'include',
      'filter',
      'fields',
      'formats',
      'limit',
      'order',
      'page',
      'debug',
      'absolute_urls',
      'collection',
      'skipPagination',
    ],
    filterTransforms: postsOnly,
    validation: {
      options: {
        include: {
          values: posts.INCLUDES,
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
        filter: refine(frame.options.filter, withoutPostsContentApiRestrictedFields),
      };
      return postsService.browsePosts(options);
    },
  },

  read: {
    headers: {
      cacheInvalidate: false,
    },
    cache: postsPublicService.service.cache,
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
    filterTransforms: postsOnly,
    validation: {
      options: {
        include: {
          values: posts.INCLUDES,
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
        filter: refine(frame.options.filter, withoutPostsContentApiRestrictedFields),
      };
      const model = await models.Post.findOne(data, options);
      if (!model) {
        throw new errors.NotFoundError({
          message: tpl(messages.postNotFound),
        });
      }

      await applyGiftAccess(frame, model);

      return model;
    },
  },
};

module.exports = controller;
