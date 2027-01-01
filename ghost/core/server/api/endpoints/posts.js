const urlUtils = require('../../../shared/url-utils').default;
const _ = require('lodash');
const models = require('../../models');
const { getCSVExportFileName } = require('./utils/csv-export-filename');
const metrics = require('@tryghost/metrics');
const getPostServiceInstance = require('../../services/posts/posts-service-instance');
const contentImportService = require('../../services/content-import');
const { restrictAdminApiQueryOptions } = require('./utils/api-filter-utils');
const { builder: f, defaultUnless, narrow } = require('../../lib/filters');
const { posts } = require('./utils/serializers/output/schemas/api-contracts/admin');
// The fields of a write the permission check reads, for its role and scope rules
const unsafeAttrs = [
  'status',
  'authors',
  'visibility',
  'tiers',
  'tags',
  'published_at',
  'email_only',
];
const postFilterTransforms = [
  narrow(f.eq('type', 'post')),
  defaultUnless(
    (key) => key.endsWith('status'),
    f.in('status', ['draft', 'published', 'scheduled', 'sent']),
  ),
];

// Only the instances that edit need metrics, to record refused saves.
const postsService = getPostServiceInstance({ metrics });

/**
 * @param {string} event
 */
function getCacheHeaderFromEventString(event, dto) {
  if (event === 'published_updated' || event === 'unpublished') {
    return true;
  }
  if (event === 'scheduled_updated' || event === 'draft_updated') {
    const baseUrl = urlUtils.urlFor({
      relativeUrl: urlUtils.urlJoin('/p', dto.uuid, '/'),
    });
    return {
      value: [
        baseUrl,
        `${baseUrl}?member_status=anonymous`,
        `${baseUrl}?member_status=free`,
        `${baseUrl}?member_status=paid`,
      ].join(', '),
    };
  }
}

/** @type {import('@tryghost/api-framework').Controller} */
const controller = {
  docName: 'posts',
  browse: {
    headers: {
      cacheInvalidate: false,
    },
    options: [
      'include',
      'filter',
      'fields',
      'collection',
      'formats',
      'limit',
      'order',
      'page',
      'debug',
      'absolute_urls',
    ],
    filterTransforms: postFilterTransforms,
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
    permissions: {
      unsafeAttrs,
    },
    query(frame) {
      return postsService.browsePosts(restrictAdminApiQueryOptions(frame.options));
    },
  },

  exportCSV: {
    options: ['limit', 'filter', 'order'],
    headers: {
      disposition: {
        type: 'csv',
        value() {
          return getCSVExportFileName('analytics');
        },
      },
      cacheInvalidate: false,
    },
    response: {
      format: 'plain',
      stream: true,
    },
    permissions: {
      method: 'browse',
      finerScope: 'post:export',
    },
    validation: {},
    async query(frame) {
      return {
        data: await postsService.export(restrictAdminApiQueryOptions(frame.options)),
        filename: getCSVExportFileName('analytics'),
      };
    },
  },

  importCSV: {
    statusCode: 202,
    headers: {
      cacheInvalidate: false,
    },
    permissions: {
      docName: 'content_imports',
      method: 'import_content',
    },
    async query(frame) {
      // The content-import service stages and validates the upload before this response;
      // Multer deletes the request temp file as soon as the 202 is sent.
      const { importId, total } = await contentImportService.importCSV({
        filePath: frame.file.path,
        fileName: frame.file.name,
        mapping: frame.data.mapping,
        requestUserEmail: frame.user ? frame.user.get('email') : null,
      });
      return { meta: { import_id: importId, total } };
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
    filterTransforms: postFilterTransforms,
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
    permissions: {
      unsafeAttrs,
    },
    query(frame) {
      return postsService.readPost(frame);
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
          values: posts.INCLUDES,
        },
        source: {
          values: ['html'],
        },
      },
    },
    permissions: {
      unsafeAttrs,
    },
    async query(frame) {
      const model = await models.Post.add(frame.data.posts[0], frame.options);
      if (model.get('status') === 'published') {
        frame.setHeader('X-Cache-Invalidate', '/*');
      }

      return model;
    },
  },

  edit: {
    headers: {
      /** @type {boolean | {value: string}} */
      cacheInvalidate: false,
    },
    options: [
      'include',
      'id',
      'formats',
      'source',
      'email_segment',
      'newsletter',
      'force_rerender',
      'save_revision',
      'convert_to_lexical',
      // NOTE: only for internal context
      'forUpdate',
      'transacting',
    ],
    filterTransforms: postFilterTransforms,
    validation: {
      options: {
        include: {
          values: posts.INCLUDES,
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
      // The newsletter and audience of a send arrive as query options
      unsafeAttrsObject(frame) {
        return {
          ..._.pick(frame.data.posts?.[0], unsafeAttrs),
          newsletter: frame.options.newsletter,
          email_segment: frame.options.email_segment,
        };
      },
    },
    async query(frame) {
      const model = await postsService.editPost(frame, {
        eventHandler: (event, dto) => {
          const cacheInvalidate = getCacheHeaderFromEventString(event, dto);
          if (cacheInvalidate === true) {
            frame.setHeader('X-Cache-Invalidate', '/*');
          } else if (cacheInvalidate?.value) {
            frame.setHeader('X-Cache-Invalidate', cacheInvalidate.value);
          }
        },
      });

      return model;
    },
  },

  bulkEdit: {
    statusCode: 200,
    headers: {
      cacheInvalidate: true,
    },
    options: ['filter'],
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
      method: 'edit',
      // A bulk edit changes no one post, so the check reads its action
      unsafeAttrsObject: (frame) => ({ bulk: frame.data.bulk }),
    },
    async query(frame) {
      return await postsService.bulkEdit(
        frame.data.bulk,
        restrictAdminApiQueryOptions(frame.options),
      );
    },
  },

  bulkDestroy: {
    statusCode: 200,
    headers: {
      cacheInvalidate: true,
    },
    options: ['filter'],
    permissions: {
      method: 'destroy',
      finerScope: 'post:bulk_destroy',
    },
    async query(frame) {
      const result = await postsService.bulkDestroy(restrictAdminApiQueryOptions(frame.options));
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
          values: posts.INCLUDES,
        },
        id: {
          required: true,
        },
      },
    },
    permissions: {
      unsafeAttrs,
    },
    async query(frame) {
      const post = await models.Post.findOne(
        {
          id: frame.options.id,
          status: 'all',
        },
        { require: false, columns: ['status'] },
      );

      if (post && post.get('status') === 'draft') {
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
      method: 'add',
    },
    async query(frame) {
      return postsService.copyPost(frame);
    },
  },
};

module.exports = controller;
