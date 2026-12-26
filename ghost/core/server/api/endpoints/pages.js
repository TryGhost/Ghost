const models = require('../../models');
const tpl = require('@tryghost/tpl');
const errors = require('@tryghost/errors');
const metrics = require('@tryghost/metrics');
const getPostServiceInstance = require('../../services/posts/posts-service-instance');
const { restrictAdminApiQueryOptions } = require('./utils/api-filter-utils');
const { builder: f, defaultUnless, narrow } = require('../../lib/filters');
const { pages } = require('./utils/serializers/output/schemas/api-contracts/admin');
// The fields of a write the permission check reads, for its role and scope rules
const UNSAFE_ATTRS = ['status', 'authors', 'visibility', 'tiers', 'tags', 'type', 'published_at'];
const pagesOnly = narrow(f.eq('type', 'page'));
const pageFilterTransforms = [
  pagesOnly,
  defaultUnless(
    (key) => key.endsWith('status'),
    f.in('status', ['draft', 'published', 'scheduled']),
  ),
];

const messages = {
  pageNotFound: 'Page not found.',
};

// Only the instances that edit need metrics, to record refused saves.
const postsService = getPostServiceInstance({ metrics });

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
      'limit',
      'order',
      'page',
      'debug',
      'absolute_urls',
    ],
    filterTransforms: pageFilterTransforms,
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
    permissions: {
      docName: 'posts',
      unsafeAttrs: UNSAFE_ATTRS,
    },
    query(frame) {
      return models.Post.findPage(restrictAdminApiQueryOptions(frame.options));
    },
  },

  read: {
    headers: {
      cacheInvalidate: false,
    },
    options: [
      'include',
      'fields',
      'formats',
      'debug',
      'absolute_urls',
      // NOTE: only for internal context
      'forUpdate',
      'transacting',
    ],
    data: ['id', 'slug', 'uuid'],
    filterTransforms: pageFilterTransforms,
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
    permissions: {
      docName: 'posts',
      unsafeAttrs: UNSAFE_ATTRS,
    },
    async query(frame) {
      const model = await models.Post.findOne(frame.data, frame.options);
      if (!model) {
        throw new errors.NotFoundError({
          message: tpl(messages.pageNotFound),
        });
      }

      return model;
    },
  },

  add: {
    statusCode: 201,
    headers: {
      cacheInvalidate: false,
    },
    options: ['include', 'formats', 'source'],
    validation: {
      options: {
        include: {
          values: pages.INCLUDES,
        },
        source: {
          values: ['html'],
        },
      },
    },
    permissions: {
      docName: 'posts',
      unsafeAttrs: UNSAFE_ATTRS,
    },
    async query(frame) {
      const model = await models.Post.add(frame.data.pages[0], frame.options);
      if (model.get('status') === 'published') {
        frame.setHeader('X-Cache-Invalidate', '/*');
      }

      return model;
    },
  },

  edit: {
    headers: {
      cacheInvalidate: false,
    },
    options: [
      'include',
      'id',
      'formats',
      'source',
      'force_rerender',
      'save_revision',
      'convert_to_lexical',
      // NOTE: only for internal context
      'forUpdate',
      'transacting',
    ],
    filterTransforms: pageFilterTransforms,
    validation: {
      options: {
        include: {
          values: pages.INCLUDES,
        },
        id: {
          required: true,
        },
        source: {
          values: ['html'],
        },
      },
    },
    permissions: {
      docName: 'posts',
      unsafeAttrs: UNSAFE_ATTRS,
    },
    async query(frame) {
      const model = await postsService.editPage(frame);

      const cacheInvalidation = postsService.handleCacheInvalidation(model);

      if (cacheInvalidation === true) {
        frame.setHeader('X-Cache-Invalidate', '/*');
      } else if (cacheInvalidation.value) {
        frame.setHeader('X-Cache-Invalidate', cacheInvalidation.value);
      }

      return model;
    },
  },

  bulkEdit: {
    statusCode: 200,
    headers: {
      cacheInvalidate: true,
    },
    options: ['filter'],
    filterTransforms: pagesOnly,
    data: ['action', 'meta'],
    validation: {
      data: {
        action: {
          required: true,
        },
      },
      options: {
        filter: {
          required: true,
        },
      },
    },
    permissions: {
      docName: 'posts',
      method: 'edit',
      // A bulk edit changes no one page, so the check reads its action
      unsafeAttrsObject: (frame) => ({ bulk: frame.data.bulk }),
    },
    async query(frame) {
      return await postsService.bulkEdit(frame.data.bulk, {
        ...restrictAdminApiQueryOptions(frame.options),
        postType: 'page',
      });
    },
  },

  bulkDestroy: {
    statusCode: 200,
    headers: {
      cacheInvalidate: true,
    },
    options: ['filter'],
    filterTransforms: pagesOnly,
    permissions: {
      docName: 'posts',
      method: 'destroy',
      finerScope: 'post:bulk_destroy',
    },
    async query(frame) {
      const result = await postsService.bulkDestroy({
        ...restrictAdminApiQueryOptions(frame.options),
        postType: 'page',
      });
      if (result.allDraft) {
        frame.setHeader('X-Cache-Invalidate', '');
      }

      return result;
    },
  },

  destroy: {
    statusCode: 204,
    headers: {
      cacheInvalidate: true,
    },
    options: ['include', 'id'],
    validation: {
      options: {
        include: {
          values: pages.INCLUDES,
        },
        id: {
          required: true,
        },
      },
    },
    permissions: {
      docName: 'posts',
      unsafeAttrs: UNSAFE_ATTRS,
    },
    async query(frame) {
      const page = await models.Post.findOne(
        {
          id: frame.options.id,
          type: 'page',
          status: 'all',
        },
        { require: false, columns: ['status'] },
      );

      if (page && page.get('status') === 'draft') {
        frame.setHeader('X-Cache-Invalidate', '');
      }

      return models.Post.destroy({ ...frame.options, require: true });
    },
  },

  copy: {
    statusCode: 201,
    headers: {
      location: {
        resolve: postsService.generateCopiedPostLocationFromUrl,
      },
      cacheInvalidate: false,
    },
    options: ['id', 'formats'],
    validation: {
      id: {
        required: true,
      },
    },
    permissions: {
      docName: 'posts',
      method: 'add',
    },
    async query(frame) {
      return postsService.copyPost(frame);
    },
  },
};

module.exports = controller;
