const assert = require('node:assert/strict');
const sinon = require('sinon');
const mapPost = require('../../../../../../../../core/server/api/endpoints/utils/serializers/output/mappers/posts');
const urlService = require('../../../../../../../../core/server/services/url');
const commentsService = require('../../../../../../../../core/server/services/comments').default;

describe('Unit: endpoints/utils/serializers/output/mappers/posts', function () {
  function createPostModel(attrs, { dbType = 'post' } = {}) {
    return {
      id: attrs.id || 'post-id',
      get(attr) {
        if (attr === 'type') {
          return dbType;
        }
        return attrs[attr];
      },
      toJSON(options = {}) {
        if (Array.isArray(options.columns)) {
          const projected = {};
          for (const column of options.columns) {
            if (Object.hasOwn(attrs, column)) {
              projected[column] = attrs[column];
            }
          }
          return projected;
        }
        return { ...attrs };
      },
    };
  }

  function createFrame({ apiType = 'admin', columns, fields } = {}) {
    return {
      apiType,
      options: columns ? { columns } : {},
      original: {
        context: {},
        ...(fields !== undefined ? { query: { fields } } : {}),
      },
    };
  }

  beforeEach(function () {
    sinon.stub(urlService, 'getUrlForResource').returns('https://example.com/post/');
    sinon.stub(commentsService, 'service').get(() => ({
      api: { enabled: 'all' },
    }));
  });

  afterEach(function () {
    sinon.restore();
  });

  describe('comments_enabled field selection', function () {
    for (const apiType of ['admin', 'content']) {
      it(`defaults comments_enabled to true for unprojected ${apiType} API post records when absent`, async function () {
        const model = createPostModel({
          id: 'post-1',
          title: 'Hello',
          status: 'published',
          visibility: 'public',
        });

        const result = await mapPost(model, createFrame({ apiType }));

        assert.equal(result.comments_enabled, true);
      });

      it(`normalizes comments_enabled for unprojected ${apiType} API post records`, async function () {
        const model = createPostModel({
          id: 'post-1',
          title: 'Hello',
          status: 'published',
          visibility: 'public',
          comments_enabled: 0,
        });

        const result = await mapPost(model, createFrame({ apiType }));

        assert.equal(result.comments_enabled, false);
      });

      it(`omits comments_enabled in ${apiType} API when excluded by frame.options.columns`, async function () {
        const model = createPostModel({
          id: 'post-1',
          title: 'Hello',
          status: 'published',
          visibility: 'public',
          comments_enabled: false,
        });

        const result = await mapPost(
          model,
          createFrame({
            apiType,
            columns: ['id', 'title'],
          }),
        );

        assert.equal(Object.hasOwn(result, 'comments_enabled'), false);
      });

      it(`omits comments_enabled in ${apiType} API when excluded by frame.original.query.fields`, async function () {
        const model = createPostModel({
          id: 'post-1',
          title: 'Hello',
          status: 'published',
          visibility: 'public',
          comments_enabled: false,
        });

        const result = await mapPost(
          model,
          createFrame({
            apiType,
            fields: 'id,title',
          }),
        );

        assert.equal(Object.hasOwn(result, 'comments_enabled'), false);
      });

      it(`includes comments_enabled in ${apiType} API when explicitly requested`, async function () {
        const model = createPostModel({
          id: 'post-1',
          title: 'Hello',
          status: 'published',
          visibility: 'public',
          comments_enabled: 0,
        });

        const result = await mapPost(
          model,
          createFrame({
            apiType,
            columns: ['id', 'comments_enabled'],
            fields: 'id,comments_enabled',
          }),
        );

        assert.equal(result.comments_enabled, false);
      });
    }
  });
});
