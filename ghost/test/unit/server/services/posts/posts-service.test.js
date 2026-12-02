const PostsService = require('../../../../../core/server/services/posts/posts-service');
const schema = require('../../../../../core/server/data/schema/schema').default;
const assert = require('node:assert/strict');
const sinon = require('sinon');
const logging = require('@tryghost/logging');
const errors = require('@tryghost/errors');

describe('Posts Service', function () {
  it('Can construct class', function () {
    new PostsService({});
  });

  describe('copyPost', function () {
    const makeModelStub = (key, value) => ({
      get(k) {
        if (k === key) {
          return value;
        }
      },
    });

    const POST_ID = 'abc123';

    let postModelStub, existingPostModel, frame;

    const makePostService = () =>
      new PostsService({
        models: {
          Post: postModelStub,
        },
      });

    beforeEach(function () {
      postModelStub = {
        add: sinon.stub(),
        findOne: sinon.stub(),
      };

      existingPostModel = {
        attributes: {
          id: POST_ID,
          uuid: 'a5b2c3d4-0000-4000-8000-000000000000',
          title: 'Test Post',
          slug: 'test-post',
          comment_id: POST_ID,
          status: 'published',
          canonical_url: 'https://example.com/original/',
          newsletter_id: 'abc123',
        },
        related: sinon.stub(),
      };

      frame = {
        options: {
          id: POST_ID,
        },
      };

      postModelStub.findOne
        .withArgs(
          {
            id: POST_ID,
            status: 'all',
          },
          frame.options,
        )
        .resolves(existingPostModel);

      postModelStub.add.resolves();

      existingPostModel.related.withArgs('authors').returns([]);
      existingPostModel.related.withArgs('tags').returns([]);
      existingPostModel.related.withArgs('posts_meta').returns({
        isNew: () => true,
      });
      existingPostModel.related.withArgs('tiers').returns([]);
    });

    it('copies a post', async function () {
      const copiedPost = {
        attributes: {
          id: 'def789',
        },
      };

      postModelStub.add.resolves(copiedPost);

      const result = await makePostService().copyPost(frame);

      // Ensure copied post is created
      sinon.assert.calledOnceWithExactly(postModelStub.add, sinon.match.object, frame.options);

      // Ensure copied post is returned
      assert.deepEqual(result, copiedPost);
    });

    it('omits unnecessary data from the copied post', async function () {
      await makePostService().copyPost(frame);

      const copiedPostData = postModelStub.add.getCall(0).args[0];

      assert.equal(copiedPostData.id, undefined);
      assert.equal(copiedPostData.uuid, undefined);
      assert.equal(copiedPostData.slug, undefined);
      assert.equal(copiedPostData.comment_id, undefined);
      assert.equal(copiedPostData.canonical_url, undefined);
      assert.equal(copiedPostData.newsletter_id, undefined);
    });

    it('updates the title of the copied post', async function () {
      await makePostService().copyPost(frame);

      const copiedPostData = postModelStub.add.getCall(0).args[0];

      assert.equal(copiedPostData.title, 'Test Post (Copy)');
    });

    it('updates the status of the copied post', async function () {
      await makePostService().copyPost(frame);

      const copiedPostData = postModelStub.add.getCall(0).args[0];

      assert.equal(copiedPostData.status, 'draft');
    });

    it('adds authors to the copied post', async function () {
      existingPostModel.related
        .withArgs('authors')
        .returns([makeModelStub('id', 'author-1'), makeModelStub('id', 'author-2')]);

      await makePostService().copyPost(frame);

      const copiedPostData = postModelStub.add.getCall(0).args[0];

      assert.deepEqual(copiedPostData.authors, [{ id: 'author-1' }, { id: 'author-2' }]);
    });

    it('adds tags to the copied post', async function () {
      existingPostModel.related
        .withArgs('tags')
        .returns([makeModelStub('id', 'tag-1'), makeModelStub('id', 'tag-2')]);

      await makePostService().copyPost(frame);

      const copiedPostData = postModelStub.add.getCall(0).args[0];

      assert.deepEqual(copiedPostData.tags, [{ id: 'tag-1' }, { id: 'tag-2' }]);
    });

    it('adds meta data to the copied post', async function () {
      const postMetaModel = {
        attributes: {
          meta_title: 'Test Post',
          meta_description: 'Test Post Description',
        },
        isNew: () => false,
      };

      existingPostModel.related.withArgs('posts_meta').returns(postMetaModel);

      await makePostService().copyPost(frame);

      const copiedPostData = postModelStub.add.getCall(0).args[0];

      assert.deepEqual(copiedPostData.posts_meta, postMetaModel.attributes);
    });

    it('adds tiers to the copied post', async function () {
      existingPostModel.related
        .withArgs('tiers')
        .returns([makeModelStub('id', 'tier-1'), makeModelStub('id', 'tier-2')]);

      await makePostService().copyPost(frame);

      const copiedPostData = postModelStub.add.getCall(0).args[0];

      assert.deepEqual(copiedPostData.tiers, [{ id: 'tier-1' }, { id: 'tier-2' }]);
    });

    it('omits unnecessary meta data from the copied post', async function () {
      const postMetaModel = {
        attributes: {
          post_id: POST_ID,
          meta_title: 'Test Post',
          meta_description: 'Test Post Description',
          email_only: 1,
          email_subject: 'Test Email Subject',
        },
        isNew: () => false,
      };

      existingPostModel.related.withArgs('posts_meta').returns(postMetaModel);

      await makePostService().copyPost(frame);

      const copiedPostData = postModelStub.add.getCall(0).args[0];

      assert.deepEqual(copiedPostData.posts_meta, {
        meta_title: postMetaModel.attributes.meta_title,
        meta_description: postMetaModel.attributes.meta_description,
      });
    });

    describe('copied fields', function () {
      const columns = (table) => Object.keys(schema[table]).filter((key) => !key.startsWith('@@'));

      it('decides whether to copy every posts column', function () {
        const excluded = [
          'id',
          'uuid',
          'slug',
          'comment_id',
          'status',
          'created_at',
          'updated_at',
          'published_at',
          'published_by',
          'auto_excerpt',
          'reading_time',
          'canonical_url',
          'newsletter_id',
        ];

        assert.deepEqual(
          [...PostsService.COPIED_POSTS_FIELDS, ...excluded].sort(),
          columns('posts').sort(),
        );
      });

      it('decides whether to copy every posts_meta column', function () {
        // Newsletter fields stay behind: copying them made published copies look like sent emails
        const excluded = ['id', 'post_id', 'email_subject', 'email_only'];

        assert.deepEqual(
          [...PostsService.COPIED_POSTS_META_FIELDS, ...excluded].sort(),
          columns('posts_meta').sort(),
        );
      });
    });
  });

  describe('generateCopiedPostLocationFromUrl', function () {
    it('generates a location from the provided url', function () {
      const postsService = new PostsService({});
      const url = 'http://foo.bar/ghost/api/admin/posts/abc123/copy/def456/';
      const expectedUrl = 'http://foo.bar/ghost/api/admin/posts/def456/';

      assert.equal(postsService.generateCopiedPostLocationFromUrl(url), expectedUrl);
    });
  });

  describe('handleCacheInvalidation', function () {
    let postsService;
    let urlUtils;

    beforeEach(function () {
      urlUtils = {
        urlFor: sinon.stub().returns('http://example.com/p/123/'),
        urlJoin: sinon.stub().returns('/p/123/'),
      };
      postsService = new PostsService({ urlUtils });
    });

    it('returns comma-separated URLs for draft posts that were changed', function () {
      const model = {
        get: sinon.stub().returns('draft'),
        previous: sinon.stub().returns('draft'),
        wasChanged: sinon.stub().returns(true),
        uuid: '123',
      };

      const result = postsService.handleCacheInvalidation(model);
      assert.deepEqual(result, {
        value: [
          '/p/123/',
          '/p/123/?member_status=anonymous',
          '/p/123/?member_status=free',
          '/p/123/?member_status=paid',
        ].join(', '),
      });
    });

    it('returns comma-separated URLs for scheduled posts that were changed', function () {
      const model = {
        get: sinon.stub().returns('scheduled'),
        wasChanged: sinon.stub().returns(true),
        uuid: '123',
      };

      const result = postsService.handleCacheInvalidation(model);
      assert.deepEqual(result, {
        value: [
          '/p/123/',
          '/p/123/?member_status=anonymous',
          '/p/123/?member_status=free',
          '/p/123/?member_status=paid',
        ].join(', '),
      });
    });
  });

  describe('editPost', function () {
    let postsService;
    let mockModels;
    let mockEmailService;
    let postEmailHandlerStub;
    const transacting = {};

    beforeEach(function () {
      mockModels = {
        Post: {
          findOne: sinon.stub(),
          edit: sinon.stub(),
          transaction: sinon.stub().callsFake(async (save) => save(transacting)),
        },
        Member: {
          findPage: sinon.stub(),
        },
        Newsletter: {
          findOne: sinon.stub(),
        },
      };

      mockEmailService = {
        checkCanSendEmail: sinon.stub().resolves(),
        createEmail: sinon.stub(),
        retryEmail: sinon.stub(),
      };

      postsService = new PostsService({
        models: mockModels,
        emailService: mockEmailService,
      });

      // Stub the postEmailHandler methods
      postEmailHandlerStub = {
        validateBeforeSave: sinon.stub().resolves(),
        createOrRetryEmail: sinon.stub().resolves(),
      };

      postsService.postEmailHandler = postEmailHandlerStub;
    });

    afterEach(function () {
      sinon.restore();
    });

    it('calls postEmailHandler.validateBeforeSave', async function () {
      const model = {
        get: sinon.stub().returns(null),
        toJSON: sinon.stub().returns({ id: 'post-123' }),
        wasChanged: sinon.stub().returns(false),
      };
      mockModels.Post.edit.resolves(model);

      const frame = {
        data: { posts: [{ status: 'draft' }] },
        options: { id: 'post-123' },
      };

      await postsService.editPost(frame);

      sinon.assert.calledOnceWithExactly(postEmailHandlerStub.validateBeforeSave, frame);
    });

    it('propagates validation errors from validateBeforeSave', async function () {
      const validationError = new Error('Email limit exceeded');
      postEmailHandlerStub.validateBeforeSave.rejects(validationError);

      const frame = {
        data: { posts: [{ status: 'published' }] },
        options: { id: 'post-123', newsletter: 'default' },
      };

      await assert.rejects(postsService.editPost(frame), (err) => {
        assert.equal(err.message, 'Email limit exceeded');
        return true;
      });

      sinon.assert.notCalled(mockModels.Post.edit);
    });

    it('calls createOrRetryEmail after editing post', async function () {
      const model = {
        toJSON: sinon.stub().returns({ id: 'post-123' }),
      };
      const preflight = { emailCount: 42 };
      mockModels.Post.edit.resolves(model);
      postEmailHandlerStub.validateBeforeSave.resolves(preflight);

      const frame = {
        data: { posts: [{ status: 'published' }] },
        options: { id: 'post-123' },
      };

      await postsService.editPost(frame);

      sinon.assert.calledOnceWithExactly(mockModels.Post.edit, frame.data.posts[0], {
        ...frame.options,
        transacting,
      });
      sinon.assert.calledOnceWithExactly(postEmailHandlerStub.createOrRetryEmail, model, {
        preflight,
        transacting,
      });
    });

    it('sends the email after the transaction commits and before responding', async function () {
      let committed = false;
      mockModels.Post.transaction.callsFake(async (save) => {
        const result = await save(transacting);
        committed = true;
        return result;
      });
      const model = { toJSON: sinon.stub().returns({ id: 'post-123' }) };
      mockModels.Post.edit.resolves(model);
      const sendEmail = sinon.stub().callsFake(async () => {
        assert.equal(committed, true);
      });
      postEmailHandlerStub.createOrRetryEmail.resolves(sendEmail);

      await postsService.editPost({
        data: { posts: [{ status: 'published' }] },
        options: { id: 'post-123' },
      });

      sinon.assert.callOrder(sendEmail, model.toJSON);
    });

    describe('with a caller-owned transaction', function () {
      async function editAndCommit(sendEmail) {
        let commit;
        const callerTransacting = {
          executionPromise: new Promise((resolve) => {
            commit = resolve;
          }),
        };
        mockModels.Post.edit.resolves({ toJSON: sinon.stub().returns({ id: 'post-123' }) });
        postEmailHandlerStub.createOrRetryEmail.resolves(sendEmail);

        await postsService.editPost({
          data: { posts: [{ status: 'published' }] },
          options: { id: 'post-123', transacting: callerTransacting },
        });

        sinon.assert.notCalled(mockModels.Post.transaction);
        sinon.assert.calledOnceWithMatch(postEmailHandlerStub.createOrRetryEmail, sinon.match.any, {
          transacting: callerTransacting,
        });
        sinon.assert.notCalled(sendEmail);

        commit();
        await new Promise(setImmediate);
      }

      it('sends the email once the caller commits', async function () {
        const sendEmail = sinon.stub().resolves();
        await editAndCommit(sendEmail);
        sinon.assert.calledOnce(sendEmail);
      });

      it('logs a send error after the caller commits', async function () {
        const error = new Error('Would go over limit');
        const logError = sinon.stub(logging, 'error');
        await editAndCommit(sinon.stub().rejects(error));
        sinon.assert.calledOnceWithExactly(logError, error);
      });
    });

    it('returns post JSON and calls eventHandler', async function () {
      const postData = { id: 'post-123', title: 'Test Post' };
      const model = {
        get: sinon.stub().callsFake((key) => {
          if (key === 'newsletter_id') {
            return null;
          }
          if (key === 'status') {
            return 'published';
          }
        }),
        previous: sinon.stub().withArgs('status').returns('draft'),
        toJSON: sinon.stub().returns(postData),
        wasChanged: sinon.stub().returns(true),
      };
      mockModels.Post.edit.resolves(model);

      const frame = {
        data: { posts: [{ status: 'published' }] },
        options: { id: 'post-123' },
      };

      const eventHandler = sinon.stub();
      const result = await postsService.editPost(frame, { eventHandler });

      assert.deepEqual(result, postData);
      sinon.assert.calledOnceWithExactly(eventHandler, 'published_updated', postData);
    });
  });

  describe('recordUpdateCollision', function () {
    const POST_ID = '6194d3ce51e2700162531a71';
    const USER_ID = '1';
    let metrics;
    let lastSavedBy;
    let mockModels;
    let flags;

    const flush = () =>
      new Promise((resolve) => {
        setImmediate(resolve);
      });

    function collision(errorDetails = {}) {
      return new errors.UpdateCollisionError({
        message: 'Saving failed! Someone else is editing this post.',
        code: 'UPDATE_COLLISION',
        errorDetails: {
          changedFields: ['lexical'],
          clientUpdatedAt: '2026-12-02T10:00:00.000Z',
          serverUpdatedAt: new Date('2026-12-02T10:00:42.000Z'),
          ...errorDetails,
        },
      });
    }

    function frameFor(context = { user: USER_ID, api_key: null, integration: null }) {
      return {
        data: { posts: [{ title: 'Stale', updated_at: '2026-12-02T10:00:00.000Z' }] },
        options: { id: POST_ID, context },
      };
    }

    function build() {
      return new PostsService({
        models: mockModels,
        metrics,
        isSet: (flag) => flags.has(flag),
      });
    }

    beforeEach(function () {
      metrics = { metric: sinon.stub() };
      lastSavedBy = sinon.stub().resolves({ actor_id: '2', actor_type: 'user' });
      flags = new Set();
      const query = {
        where: sinon.stub().returnsThis(),
        orderBy: sinon.stub().returnsThis(),
        first: lastSavedBy,
      };
      mockModels = {
        Base: { knex: sinon.stub().returns(query) },
        Post: {
          edit: sinon.stub(),
          transaction: sinon.stub().callsFake(async (save) => save({})),
        },
      };
    });

    afterEach(function () {
      sinon.restore();
    });

    it('records a refused post save and rethrows the same error, without waiting for the metric', async function () {
      const error = collision();
      mockModels.Post.edit.rejects(error);
      lastSavedBy.returns(new Promise(() => {}));
      const service = build();
      service.postEmailHandler = { validateBeforeSave: sinon.stub().resolves() };

      await assert.rejects(service.editPost(frameFor()), (err) => err === error);
      sinon.assert.notCalled(metrics.metric);
    });

    it('edits a page as the model does, and records a refused page save', async function () {
      const model = { id: POST_ID };
      const frame = { data: { pages: [{ title: 'Page' }] }, options: { id: POST_ID, context: {} } };
      mockModels.Post.edit.resolves(model);
      const service = build();
      assert.equal(await service.editPage(frame), model);
      sinon.assert.calledOnceWithExactly(mockModels.Post.edit, frame.data.pages[0], frame.options);

      const error = collision();
      mockModels.Post.edit.rejects(error);
      await assert.rejects(service.editPage(frame), (err) => err === error);
      await flush();
      sinon.assert.calledOnceWithMatch(metrics.metric, 'post-save-collision', { resource: 'page' });
    });

    it('records what was refused, by whom, and how far behind the writer was', async function () {
      flags.add('editorLease');
      build().recordUpdateCollision(collision(), frameFor(), 'post');
      await flush();

      sinon.assert.calledOnceWithExactly(metrics.metric, 'post-save-collision', {
        resource: 'post',
        actor: 'session',
        fields: 'content',
        leaseFlag: true,
        stalenessS: 42,
        staleness: '15s-1m',
        sameUser: false,
      });
      sinon.assert.calledWith(mockModels.Base.knex, 'actions');
      sinon.assert.calledWith(lastSavedBy, 'actor_id', 'actor_type');
    });

    it('records a page, a staff token, other fields and the same user', async function () {
      lastSavedBy.resolves({ actor_id: USER_ID, actor_type: 'user' });
      build().recordUpdateCollision(
        collision({ changedFields: ['feature_image', 'tags'] }),
        frameFor({ user: USER_ID, api_key: { id: 'k', type: 'admin' }, integration: null }),
        'page',
      );
      await flush();

      sinon.assert.calledOnceWithMatch(metrics.metric, 'post-save-collision', {
        resource: 'page',
        actor: 'staff-token',
        fields: 'other',
        leaseFlag: false,
        sameUser: true,
      });
    });

    it('records an integration without reading who last saved', async function () {
      build().recordUpdateCollision(
        collision({ changedFields: ['title', 'slug'] }),
        frameFor({ user: null, api_key: { id: 'k', type: 'admin' }, integration: { id: 'i' } }),
        'post',
      );
      await flush();

      const [, value] = metrics.metric.firstCall.args;
      assert.equal(value.actor, 'integration');
      assert.equal(value.fields, 'both');
      assert.equal('sameUser' in value, false);
      sinon.assert.notCalled(mockModels.Base.knex);
    });

    it('counts a last save by an integration as another user, and nothing when none was recorded', async function () {
      lastSavedBy.onFirstCall().resolves({ actor_id: USER_ID, actor_type: 'integration' });
      lastSavedBy.onSecondCall().resolves(undefined);
      const service = build();
      service.recordUpdateCollision(collision(), frameFor(), 'post');
      await flush();
      service.recordUpdateCollision(collision(), frameFor(), 'post');
      await flush();

      const [first, second] = metrics.metric.getCalls().map(({ args }) => args[1]);
      assert.equal(first.sameUser, false);
      assert.equal('sameUser' in second, false);
    });

    it('buckets how far behind the writer was', async function () {
      const cases = [
        [-2, 'negative'],
        [0, 'under-15s'],
        [59, '15s-1m'],
        [60, '1m-10m'],
        [3599, '10m-1h'],
        [3600, '1h-1d'],
        [86400, 'over-1d'],
      ];
      const service = build();
      for (const [seconds] of cases) {
        service.recordUpdateCollision(
          collision({
            serverUpdatedAt: new Date(Date.parse('2026-12-02T10:00:00.000Z') + seconds * 1000),
          }),
          frameFor(),
          'post',
        );
      }
      await flush();

      assert.deepEqual(
        metrics.metric.getCalls().map(({ args }) => [args[1].stalenessS, args[1].staleness]),
        cases,
      );
    });

    it('leaves out what it cannot work out, and still records the rest', async function () {
      lastSavedBy.rejects(new Error('ER_LOCK_WAIT_TIMEOUT'));
      build().recordUpdateCollision(
        collision({ clientUpdatedAt: undefined }),
        frameFor({}),
        'post',
      );
      build().recordUpdateCollision(collision(), frameFor(), 'post');
      await flush();

      const [first, second] = metrics.metric.getCalls().map(({ args }) => args[1]);
      assert.equal(first.actor, 'internal');
      assert.equal('stalenessS' in first, false);
      assert.equal('staleness' in first, false);
      assert.equal('sameUser' in second, false);
    });

    it('ignores other errors, and does nothing without metrics', async function () {
      const service = build();
      service.recordUpdateCollision(
        new errors.ValidationError({ message: 'no' }),
        frameFor(),
        'post',
      );
      service.recordUpdateCollision(null, frameFor(), 'post');
      new PostsService({ models: mockModels }).recordUpdateCollision(
        collision(),
        frameFor(),
        'post',
      );
      await flush();

      sinon.assert.notCalled(metrics.metric);
      sinon.assert.notCalled(mockModels.Base.knex);
    });

    it('logs a metric that throws, and leaves the refused save as it was', async function () {
      const error = collision();
      const failure = new Error('metric failed');
      metrics.metric.throws(failure);
      const logged = sinon.stub(logging, 'error');
      mockModels.Post.edit.rejects(error);
      const service = build();
      service.postEmailHandler = { validateBeforeSave: sinon.stub().resolves() };

      await assert.rejects(service.editPost(frameFor()), (err) => err === error);
      await flush();

      sinon.assert.calledOnceWithExactly(logged, failure);
    });

    it('records nothing for a save that succeeds', async function () {
      mockModels.Post.edit.resolves({
        toJSON: () => ({ id: POST_ID }),
        get: () => null,
        wasChanged: () => false,
      });
      const service = build();
      service.postEmailHandler = {
        validateBeforeSave: sinon.stub().resolves(),
        createOrRetryEmail: sinon.stub().resolves(),
      };

      await service.editPost(frameFor());
      await flush();

      sinon.assert.notCalled(metrics.metric);
    });
  });

  describe('getChanges', function () {
    let postsService;

    beforeEach(function () {
      postsService = new PostsService({});
    });

    it('returns correct change type for status transitions', function () {
      const testCases = [
        // [currentStatus, previousStatus, expected]
        ['published', 'draft', 'published_updated'],
        ['draft', 'published', 'unpublished'],
        ['draft', 'draft', 'draft_updated'],
        ['scheduled', 'draft', 'scheduled_updated'],
      ];

      for (const [currentStatus, previousStatus, expected] of testCases) {
        const model = {
          get: sinon.stub().withArgs('status').returns(currentStatus),
          previous: sinon.stub().withArgs('status').returns(previousStatus),
          wasChanged: sinon.stub().returns(true),
        };

        assert.equal(
          postsService.getChanges(model),
          expected,
          `getChanges with status ${currentStatus} (prev: ${previousStatus}) should be ${expected}`,
        );
      }
    });
  });
});
