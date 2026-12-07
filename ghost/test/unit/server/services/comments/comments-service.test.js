const assert = require('node:assert/strict');
const sinon = require('sinon');
const mingo = require('mingo');
const errors = require('@tryghost/errors');
const { EventBus } = require('#foundation/events');
const { MemberCommentEvent } = require('../../../../../core/shared/events');
const { mockSystemTime } = require('../../../../utils/clock-utils');
const CommentsService = require('../../../../../core/server/services/comments/comments-service');
const { createLoggingFake } = require('../../../../utils/logging-utils');

describe('Comments Service: CommentsService', function () {
  afterEach(function () {
    sinon.restore();
  });

  function voteModel({ id, score }) {
    return {
      id,
      get: sinon.stub().withArgs('score').returns(score),
      destroy: sinon.stub().resolves(),
    };
  }

  function buildCommentModel(attributes) {
    return {
      id: attributes.id,
      get: sinon.stub().callsFake((key) => attributes[key]),
    };
  }

  function createClassInstance({ commentsEnabled = 'all', commentStatus = 'published' } = {}) {
    let lastCommentColumns;
    const commentFetchModels = [];
    const memberModel = {
      id: 'member-id',
      get: sinon.stub().withArgs('status').returns('paid'),
      toJSON: sinon.stub().returns({ status: 'paid' }),
    };
    const postModel = {
      id: 'post-id',
      toJSON: sinon.stub().returns({ id: 'post-id' }),
    };
    const commentModel = {
      id: 'comment-id',
      get: sinon.stub().callsFake((key) => {
        const values = {
          id: 'comment-id',
          post_id: 'post-id',
          parent_id: null,
          member_id: 'member-id',
          html: '<p>Comment</p>',
          created_at: new Date('2026-01-01T00:00:00.000Z'),
          status: commentStatus,
        };

        if (lastCommentColumns && !lastCommentColumns.includes(key)) {
          return key === 'status' ? 'published' : undefined;
        }

        return values[key];
      }),
    };
    const commentLikeQuery = {
      where: sinon.stub().returnsThis(),
      orderBy: sinon.stub().returnsThis(),
    };
    const commentLikeCollection = {
      query: sinon.stub().callsFake((callback) => {
        callback(commentLikeQuery);
      }),
      fetchAll: sinon.stub().resolves({ models: [] }),
    };
    const createCommentFetchModel = () => {
      const filters = {};
      const commentFetchQuery = {
        where: sinon.stub().callsFake((column, value) => {
          filters[column] = value;
          return commentFetchQuery;
        }),
        whereIn: sinon.stub().callsFake((column, value) => {
          filters[column] = value;
          return commentFetchQuery;
        }),
        forUpdate: sinon.stub().returnsThis(),
      };
      const commentFetchModel = {
        filters,
        query: sinon.stub().callsFake((callback) => {
          callback(commentFetchQuery);
          return commentFetchModel;
        }),
        fetch: sinon.stub().callsFake(async (options = {}) => {
          lastCommentColumns = options.columns;
          const expectedId = filters['comments.id'];
          const expectedStatus = filters['comments.status'];

          if (expectedId && expectedId !== commentModel.id) {
            return null;
          }

          if (Array.isArray(expectedStatus) && !expectedStatus.includes(commentStatus)) {
            return null;
          }

          if (
            expectedStatus &&
            !Array.isArray(expectedStatus) &&
            expectedStatus !== commentStatus
          ) {
            return null;
          }

          return commentModel;
        }),
      };
      commentFetchModels.push(commentFetchModel);
      return commentFetchModel;
    };
    const models = {
      Base: {
        transaction: sinon.stub().callsFake(async (callback) => {
          return await callback('transaction');
        }),
      },
      Member: {
        findOne: sinon.stub().resolves(memberModel),
      },
      Comment: {
        findOne: sinon.stub().callsFake(async (data, options = {}) => {
          lastCommentColumns = options.columns;
          if (data.id && data.id !== commentModel.id) {
            return null;
          }

          if (
            options.filter &&
            !new mingo.Query(options.filter.node).test({ status: commentStatus })
          ) {
            return null;
          }

          if (data.status && data.status !== commentStatus) {
            return null;
          }

          return commentModel;
        }),
        forge: sinon.stub().callsFake(createCommentFetchModel),
        findPage: sinon.stub().resolves({ data: [], meta: {} }),
        add: sinon.stub().resolves(commentModel),
        edit: sinon.stub().resolves(commentModel),
      },
      Post: {
        findOne: sinon.stub().resolves(postModel),
      },
      CommentLike: {
        forge: sinon.stub().returns(commentLikeCollection),
        add: sinon.stub().resolves({ id: 'like-id' }),
        edit: sinon.stub().resolves({ id: 'like-id' }),
        destroy: sinon.stub().resolves(),
      },
      CommentReport: {
        findOne: sinon.stub().resolves(null),
        add: sinon.stub().resolves({ id: 'report-id' }),
      },
    };

    // A real bus, so a payload that fails the event's schema reaches `eventBusLogger.warn`.
    const eventBusLogger = { error: sinon.stub(), warn: sinon.stub() };
    const eventBus = new EventBus({ logger: eventBusLogger, afterCommit: (_tx, fn) => fn() });
    sinon.spy(eventBus, 'emit');
    const byNQL = sinon.stub().returns('where-by-nql');

    const instance = new CommentsService({
      config: {},
      logging: createLoggingFake(),
      models,
      mailer: {},
      settingsCache: {
        get: sinon.stub().withArgs('comments_enabled').returns(commentsEnabled),
      },
      settingsHelpers: {},
      urlService: { getRequiredRelations: sinon.stub().returns([]) },
      urlUtils: {},
      contentGating: {
        BLOCK_ACCESS: 'block',
        checkPostAccess: sinon.stub().returns('allow'),
      },
      eventBus,
      MemberCommentEvent,
      byNQL,
      t: (key) => key,
      createUnsubscribeUrl: sinon.stub().returns('https://example.com/unsubscribe/'),
      readTemplate: sinon.stub().resolves(''),
    });
    instance.emails.notifyReport = sinon.stub().resolves();

    return {
      instance,
      models,
      memberModel,
      commentModel,
      commentFetchModels,
      commentLikeQuery,
      commentLikeCollection,
      eventBus,
      eventBusLogger,
      byNQL,
    };
  }

  describe('likeComment', function () {
    it('adds a like score when there is no existing vote', async function () {
      const { instance, models, commentLikeQuery } = createClassInstance();

      await instance.likeComment(
        'comment-id',
        { id: 'member-id' },
        { context: { member: { id: 'member-id' } } },
      );

      sinon.assert.calledWith(commentLikeQuery.where, 'comment_likes.comment_id', 'comment-id');
      sinon.assert.calledWith(commentLikeQuery.where, 'comment_likes.member_id', 'member-id');
      sinon.assert.calledWith(commentLikeQuery.orderBy, 'comment_likes.created_at', 'asc');
      sinon.assert.calledWith(models.CommentLike.add, {
        member_id: 'member-id',
        comment_id: 'comment-id',
        score: 1,
      });
    });

    it('checks comment status with a lean lookup inside the vote transaction', async function () {
      const { instance, models, commentFetchModels } = createClassInstance();

      await instance.likeComment(
        'comment-id',
        { id: 'member-id' },
        { context: { member: { id: 'member-id' } } },
      );

      sinon.assert.notCalled(models.Comment.findOne);
      assert.equal(commentFetchModels[0].filters['comments.id'], 'comment-id');
      assert.equal(commentFetchModels[0].filters['comments.status'], 'published');
      sinon.assert.calledWith(
        commentFetchModels[0].fetch,
        sinon.match({
          transacting: 'transaction',
          columns: ['id', 'post_id'],
        }),
      );
    });

    it('replaces duplicate existing votes with one like score', async function () {
      const { instance, models, commentLikeCollection } = createClassInstance();
      const votes = [
        voteModel({ id: 'vote-1', score: -1 }),
        voteModel({ id: 'vote-2', score: -1 }),
        voteModel({ id: 'vote-3', score: 1 }),
      ];
      commentLikeCollection.fetchAll.resolves({ models: votes });

      await instance.likeComment(
        'comment-id',
        { id: 'member-id' },
        { context: { member: { id: 'member-id' } } },
      );

      votes.forEach((vote) => {
        sinon.assert.calledOnce(vote.destroy);
        sinon.assert.calledWith(
          vote.destroy,
          sinon.match({
            transacting: 'transaction',
          }),
        );
      });
      sinon.assert.calledWith(models.CommentLike.add, {
        member_id: 'member-id',
        comment_id: 'comment-id',
        score: 1,
      });
    });

    it('rejects one existing like without rewriting the row', async function () {
      const { instance, models, commentLikeCollection } = createClassInstance();
      const vote = voteModel({ id: 'vote-1', score: 1 });
      commentLikeCollection.fetchAll.resolves({ models: [vote] });

      await assert.rejects(
        () =>
          instance.likeComment(
            'comment-id',
            { id: 'member-id' },
            { context: { member: { id: 'member-id' } } },
          ),
        errors.BadRequestError,
      );

      sinon.assert.notCalled(vote.destroy);
      sinon.assert.notCalled(models.CommentLike.add);
    });
  });

  describe('dislikeComment', function () {
    it('replaces an existing like score with a dislike score', async function () {
      const { instance, models, commentLikeCollection } = createClassInstance();
      const vote = voteModel({ id: 'vote-id', score: 1 });
      commentLikeCollection.fetchAll.resolves({ models: [vote] });

      await instance.dislikeComment(
        'comment-id',
        { id: 'member-id' },
        { context: { member: { id: 'member-id' } } },
      );

      sinon.assert.calledOnce(vote.destroy);
      sinon.assert.calledWith(models.CommentLike.add, {
        member_id: 'member-id',
        comment_id: 'comment-id',
        score: -1,
      });
    });

    it('adds a dislike score', async function () {
      const { instance, models } = createClassInstance();

      await instance.dislikeComment('comment-id', { id: 'member-id' });

      sinon.assert.calledOnce(models.Member.findOne);
      sinon.assert.calledWith(models.CommentLike.add, {
        member_id: 'member-id',
        comment_id: 'comment-id',
        score: -1,
      });
    });
  });

  describe('unlikeComment', function () {
    it('removes every positive duplicate vote', async function () {
      const { instance, commentLikeCollection, commentLikeQuery } = createClassInstance();
      const positiveVotes = [
        voteModel({ id: 'vote-1', score: 1 }),
        voteModel({ id: 'vote-2', score: 1 }),
      ];
      commentLikeCollection.fetchAll.resolves({ models: positiveVotes });

      await instance.unlikeComment('comment-id', { id: 'member-id' });

      sinon.assert.calledWith(commentLikeQuery.where, 'comment_likes.comment_id', 'comment-id');
      sinon.assert.calledWith(commentLikeQuery.where, 'comment_likes.member_id', 'member-id');
      sinon.assert.calledWith(commentLikeQuery.where, 'comment_likes.score', 1);
      positiveVotes.forEach((vote) => {
        sinon.assert.calledOnce(vote.destroy);
      });
    });
  });

  describe('undislikeComment', function () {
    it('removes every negative duplicate vote', async function () {
      const { instance, commentLikeCollection, commentLikeQuery } = createClassInstance();
      const negativeVotes = [
        voteModel({ id: 'vote-2', score: -1 }),
        voteModel({ id: 'vote-3', score: -1 }),
      ];
      commentLikeCollection.fetchAll.resolves({ models: negativeVotes });

      await instance.undislikeComment('comment-id', { id: 'member-id' });

      sinon.assert.calledWith(commentLikeQuery.where, 'comment_likes.score', -1);
      negativeVotes.forEach((vote) => {
        sinon.assert.calledOnce(vote.destroy);
      });
    });
  });

  describe('comment votes without post access', function () {
    function createBlockedInstance() {
      const setup = createClassInstance();
      setup.instance.contentGating.checkPostAccess.returns('block');
      return setup;
    }

    for (const action of ['likeComment', 'dislikeComment']) {
      it(`rejects ${action} before changing votes`, async function () {
        const { instance, models, commentLikeCollection } = createBlockedInstance();
        const vote = voteModel({ id: 'vote-id', score: action === 'likeComment' ? -1 : 1 });
        commentLikeCollection.fetchAll.resolves({ models: [vote] });

        await assert.rejects(
          () => instance[action]('comment-id', { id: 'member-id' }),
          errors.NoPermissionError,
        );

        sinon.assert.calledWith(models.Post.findOne, { id: 'post-id' });
        sinon.assert.notCalled(vote.destroy);
        sinon.assert.notCalled(models.CommentLike.add);
      });
    }

    for (const [action, score] of [
      ['unlikeComment', 1],
      ['undislikeComment', -1],
    ]) {
      it(`allows ${action} so members can remove their own votes`, async function () {
        const { instance, commentLikeCollection } = createBlockedInstance();
        const vote = voteModel({ id: 'vote-id', score });
        commentLikeCollection.fetchAll.resolves({ models: [vote] });

        await instance[action]('comment-id', { id: 'member-id' });

        sinon.assert.calledOnce(vote.destroy);
      });
    }
  });

  describe('comment votes on non-public comments', function () {
    async function assertVoteActionRejects(status, run) {
      const { instance, models, commentLikeCollection } = createClassInstance({
        commentStatus: status,
      });

      await assert.rejects(() => run(instance), errors.NotFoundError);

      sinon.assert.notCalled(commentLikeCollection.fetchAll);
      sinon.assert.notCalled(models.CommentLike.add);
    }

    it('does not add votes to hidden or deleted comments', async function () {
      for (const status of ['hidden', 'deleted']) {
        await assertVoteActionRejects(status, (instance) => {
          return instance.likeComment(
            'comment-id',
            { id: 'member-id' },
            {
              columns: ['id'],
              context: { member: { id: 'member-id' } },
            },
          );
        });
      }
    });

    it('does not clear votes from hidden or deleted comments', async function () {
      for (const status of ['hidden', 'deleted']) {
        await assertVoteActionRejects(status, (instance) => {
          return instance.unlikeComment(
            'comment-id',
            { id: 'member-id' },
            {
              columns: ['id'],
              context: { member: { id: 'member-id' } },
            },
          );
        });
      }
    });
  });

  describe('reportComment', function () {
    it('creates a report for a published comment', async function () {
      const { instance, models, commentModel } = createClassInstance();
      const reporter = { id: 'member-id' };
      instance.emails.notifyReport.callsFake((comment) => {
        assert.equal(comment.get('post_id'), 'post-id');
        assert.equal(comment.get('member_id'), 'member-id');
        assert.equal(comment.get('html'), '<p>Comment</p>');
        assert.deepEqual(comment.get('created_at'), new Date('2026-01-01T00:00:00.000Z'));
      });

      await instance.reportComment('comment-id', reporter, {
        columns: ['id'],
        context: { member: reporter },
      });

      sinon.assert.calledWith(models.CommentReport.findOne, {
        comment_id: 'comment-id',
        member_id: 'member-id',
      });
      sinon.assert.calledWith(models.CommentReport.add, {
        comment_id: 'comment-id',
        member_id: 'member-id',
      });
      sinon.assert.calledWith(instance.emails.notifyReport, commentModel, reporter);
    });

    it('does not report hidden or deleted comments', async function () {
      for (const status of ['hidden', 'deleted']) {
        const { instance, models } = createClassInstance({ commentStatus: status });
        const reporter = { id: 'member-id' };

        await assert.rejects(
          () =>
            instance.reportComment('comment-id', reporter, {
              columns: ['id'],
              context: { member: reporter },
            }),
          errors.NotFoundError,
        );

        sinon.assert.notCalled(models.CommentReport.findOne);
        sinon.assert.notCalled(models.CommentReport.add);
        sinon.assert.notCalled(instance.emails.notifyReport);
      }
    });
  });

  describe('getCommentByID', function () {
    it('uses an exact comment lookup for member-facing direct reads', async function () {
      const { instance, models } = createClassInstance();
      const id = "missing',id:'comment-id";

      await assert.rejects(
        () => instance.getCommentByID(id, { context: { member: { id: 'member-id' } } }),
        errors.NotFoundError,
      );

      // The id is still matched via the data hash (not interpolated into the
      // status filter), so a crafted id stays inert: one keyed findOne, no findPage.
      sinon.assert.calledOnce(models.Comment.findOne);
      sinon.assert.calledWith(models.Comment.findOne, {
        id,
      });
      sinon.assert.notCalled(models.Comment.findPage);
    });

    it('returns hidden comments to member-facing direct reads', async function () {
      const { instance, models, commentModel } = createClassInstance({ commentStatus: 'hidden' });

      const result = await instance.getCommentByID('comment-id', {
        columns: ['id'],
        context: { member: { id: 'member-id' } },
      });

      assert.equal(result, commentModel);
      // A single row is fetched and its status checked in memory, rather than
      // one query per allowed status.
      sinon.assert.calledOnce(models.Comment.findOne);
      sinon.assert.calledWith(models.Comment.findOne, {
        id: 'comment-id',
      });
    });

    it('does not return deleted comments to member-facing direct reads', async function () {
      const { instance } = createClassInstance({ commentStatus: 'deleted' });

      await assert.rejects(
        () =>
          instance.getCommentByID('comment-id', {
            columns: ['id'],
            context: { member: { id: 'member-id' } },
          }),
        errors.NotFoundError,
      );
    });
  });

  describe('replyToComment', function () {
    it('allows replies to hidden parent comments even when requested fields omit internal columns', async function () {
      const { instance, models } = createClassInstance({ commentStatus: 'hidden' });

      await instance.replyToComment('comment-id', undefined, 'member-id', '<p>Reply</p>', {
        columns: ['id'],
        context: {
          internal: true,
          member: { id: 'member-id' },
        },
      });

      sinon.assert.calledWith(
        models.Comment.add,
        sinon.match({
          post_id: 'post-id',
          member_id: 'member-id',
          parent_id: 'comment-id',
          html: '<p>Reply</p>',
          status: 'published',
        }),
      );
    });

    it('keeps hidden in_reply_to links so live descendants stay threaded', async function () {
      const { instance, models } = createClassInstance();
      const parentComment = buildCommentModel({
        id: 'parent-id',
        post_id: 'post-id',
        parent_id: null,
        status: 'published',
      });
      const hiddenReply = buildCommentModel({
        id: 'reply-id',
        post_id: 'post-id',
        parent_id: 'parent-id',
        status: 'hidden',
      });
      const commentsById = { 'parent-id': parentComment, 'reply-id': hiddenReply };

      // Parent and in_reply_to are resolved through the lean lookup, which
      // applies the allowed statuses in the query — so the fake filters on the
      // captured `whereIn`/`where` values rather than returning blindly by id.
      models.Comment.forge.callsFake(() => {
        const filters = {};
        const query = {
          where: sinon.stub().callsFake((column, value) => {
            filters[column] = value;
            return query;
          }),
          whereIn: sinon.stub().callsFake((column, value) => {
            filters[column] = value;
            return query;
          }),
          forUpdate: sinon.stub().returnsThis(),
        };
        const model = {
          query: sinon.stub().callsFake((callback) => {
            callback(query);
            return model;
          }),
          fetch: sinon.stub().callsFake(async () => {
            const target = commentsById[filters['comments.id']];
            if (!target) {
              return null;
            }

            const statuses = filters['comments.status'];
            if (Array.isArray(statuses) && !statuses.includes(target.get('status'))) {
              return null;
            }

            return target;
          }),
        };
        return model;
      });

      await instance.replyToComment('parent-id', 'reply-id', 'member-id', '<p>Reply</p>', {
        columns: ['id'],
        context: {
          internal: true,
          member: { id: 'member-id' },
        },
      });

      sinon.assert.calledWith(
        models.Comment.add,
        sinon.match({
          post_id: 'post-id',
          member_id: 'member-id',
          parent_id: 'parent-id',
          in_reply_to_id: 'reply-id',
          html: '<p>Reply</p>',
          status: 'published',
        }),
      );
    });

    it('drops the in_reply_to link instead of rejecting when the target does not exist', async function () {
      // The concession: a deleted/missing/cross-thread target is simply not a
      // valid anchor, so the reply still posts without the reference rather than
      // failing outright. (Deleted and missing now behave identically.)
      const { instance, models } = createClassInstance();

      await instance.replyToComment('comment-id', 'does-not-exist', 'member-id', '<p>Reply</p>', {
        context: { internal: true, member: { id: 'member-id' } },
      });

      sinon.assert.calledWith(
        models.Comment.add,
        sinon.match({
          parent_id: 'comment-id',
          in_reply_to_id: null,
          html: '<p>Reply</p>',
          status: 'published',
        }),
      );
    });

    it('emits MemberCommentEvent without a transaction after saving a reply', async function () {
      const { instance, models, eventBus, eventBusLogger } = createClassInstance();
      instance.emails.notifyPostAuthors = sinon.stub().resolves();
      instance.emails.notifyParentCommentAuthor = sinon.stub().resolves();

      await instance.replyToComment('comment-id', undefined, 'member-id', '<p>Reply</p>', {
        context: { internal: true, member: { id: 'member-id' } },
      });

      sinon.assert.calledOnce(models.Comment.add);
      sinon.assert.calledOnce(eventBus.emit);
      assert.equal(eventBus.emit.firstCall.args.length, 2);
      assert.equal(eventBus.emit.firstCall.args[0], MemberCommentEvent);
      const emittedPayload = eventBus.emit.firstCall.args[1];
      assert.equal(emittedPayload.memberId, 'member-id');
      assert.equal(emittedPayload.postId, 'post-id');
      assert.equal(emittedPayload.commentId, 'comment-id');
      assert.ok(emittedPayload.timestamp instanceof Date);
      sinon.assert.notCalled(eventBusLogger.warn);
    });
  });

  describe('sendNewCommentNotifications', function () {
    function setupNotificationTest({
      parentMemberId,
      inReplyToMemberId,
      parentStatus = 'published',
      parentNotified = parentStatus === 'published',
    }) {
      const { instance, models } = createClassInstance();
      instance.emails.notifyPostAuthors = sinon.stub().resolves();
      // Mirrors the real contract: resolves with the notified member id, or undefined when it bails out
      instance.emails.notifyParentCommentAuthor = sinon.stub().resolves();
      instance.emails.notifyParentCommentAuthor
        .withArgs(sinon.match.any, sinon.match({ type: 'parent' }))
        .resolves(parentNotified ? parentMemberId : undefined);

      const commentsById = {
        'parent-id': buildCommentModel({
          id: 'parent-id',
          member_id: parentMemberId,
          status: parentStatus,
        }),
        'in-reply-to-id': buildCommentModel({
          id: 'in-reply-to-id',
          member_id: inReplyToMemberId,
          status: 'published',
        }),
      };
      models.Comment.findOne.callsFake(async (data) => commentsById[data.id] || null);

      const reply = buildCommentModel({
        id: 'reply-id',
        parent_id: 'parent-id',
        in_reply_to_id: 'in-reply-to-id',
        member_id: 'replier-id',
      });

      return { instance, reply };
    }

    it('sends a single email when the same member authored the parent and in_reply_to comments', async function () {
      const { instance, reply } = setupNotificationTest({
        parentMemberId: 'author-id',
        inReplyToMemberId: 'author-id',
      });

      await instance.sendNewCommentNotifications(reply);

      sinon.assert.calledOnce(instance.emails.notifyParentCommentAuthor);
      sinon.assert.calledWithMatch(instance.emails.notifyParentCommentAuthor, reply, {
        type: 'parent',
      });
    });

    it('sends both emails when the parent and in_reply_to comments have different authors', async function () {
      const { instance, reply } = setupNotificationTest({
        parentMemberId: 'author-a',
        inReplyToMemberId: 'author-b',
      });

      await instance.sendNewCommentNotifications(reply);

      sinon.assert.calledTwice(instance.emails.notifyParentCommentAuthor);
      sinon.assert.calledWithMatch(instance.emails.notifyParentCommentAuthor, reply, {
        type: 'parent',
      });
      sinon.assert.calledWithMatch(instance.emails.notifyParentCommentAuthor, reply, {
        type: 'in_reply_to',
      });
    });

    it("still sends the in_reply_to email when the shared author's parent comment is not published", async function () {
      // The parent notification is only sent for published parent comments, so
      // in this case there is no duplicate to suppress.
      const { instance, reply } = setupNotificationTest({
        parentMemberId: 'author-id',
        inReplyToMemberId: 'author-id',
        parentStatus: 'hidden',
      });

      await instance.sendNewCommentNotifications(reply);

      sinon.assert.calledWithMatch(instance.emails.notifyParentCommentAuthor, reply, {
        type: 'in_reply_to',
      });
    });

    it('still sends the in_reply_to email when the parent notification bails for a reason other than status', async function () {
      const { instance, reply } = setupNotificationTest({
        parentMemberId: 'author-id',
        inReplyToMemberId: 'author-id',
        parentNotified: false,
      });

      await instance.sendNewCommentNotifications(reply);

      sinon.assert.calledWithMatch(instance.emails.notifyParentCommentAuthor, reply, {
        type: 'in_reply_to',
      });
    });

    it('passes the already-loaded in_reply_to comment through instead of re-querying it', async function () {
      const { instance, reply } = setupNotificationTest({
        parentMemberId: 'author-a',
        inReplyToMemberId: 'author-b',
      });

      await instance.sendNewCommentNotifications(reply);

      const inReplyToCall = instance.emails.notifyParentCommentAuthor
        .getCalls()
        .find((call) => call.args[1].type === 'in_reply_to');
      assert.equal(inReplyToCall.args[1].parent.get('id'), 'in-reply-to-id');
    });
  });

  describe('editCommentContent', function () {
    it('checks ownership before returning an unchanged comment', async function () {
      const { instance, commentModel } = createClassInstance();
      commentModel.get.withArgs('member_id').returns('owner-id');

      await assert.rejects(
        () =>
          instance.editCommentContent('comment-id', 'member-id', undefined, {
            context: { member: { id: 'member-id' } },
          }),
        errors.NoPermissionError,
      );
    });

    it('selects member_id before checking ownership when requested fields omit it', async function () {
      const { instance, models, commentModel } = createClassInstance();

      const result = await instance.editCommentContent('comment-id', 'member-id', undefined, {
        columns: ['id'],
        context: { member: { id: 'member-id' } },
      });

      assert.equal(result, commentModel);
      sinon.assert.notCalled(models.Comment.edit);
    });

    it('stamps edited_at with the current time when saving new content', async function () {
      const now = new Date('2026-05-05T10:20:30.000Z');
      mockSystemTime(now);
      const { instance, models } = createClassInstance();
      const options = { context: { member: { id: 'member-id' } } };

      await instance.editCommentContent('comment-id', 'member-id', '<p>Edited</p>', options);

      sinon.assert.calledOnceWithExactly(
        models.Comment.edit,
        { html: '<p>Edited</p>', edited_at: now },
        { id: 'comment-id', require: true, ...options },
      );
    });
  });

  describe('moderateComment', function () {
    const now = new Date('2026-05-05T10:20:30.000Z');
    const options = { context: { user: 'user-id' } };

    beforeEach(function () {
      mockSystemTime(now);
    });

    it('stamps pinned_at with the current time when pinning an unpinned comment', async function () {
      const { instance, models } = createClassInstance();

      await instance.moderateComment('comment-id', { pinned: true }, options);

      sinon.assert.calledOnceWithExactly(
        models.Comment.edit,
        { pinned_at: now },
        { id: 'comment-id', require: true, ...options },
      );
    });

    it('keeps the existing pinned_at when a pinned comment is pinned again', async function () {
      const { instance, models, commentModel } = createClassInstance();
      const pinnedAt = new Date('2026-01-01T00:00:00.000Z');
      commentModel.get.withArgs('pinned_at').returns(pinnedAt);

      await instance.moderateComment('comment-id', { pinned: true }, options);

      sinon.assert.calledOnceWithExactly(
        models.Comment.edit,
        { pinned_at: pinnedAt },
        { id: 'comment-id', require: true, ...options },
      );
    });

    it('clears pinned_at when unpinning without reading the comment', async function () {
      const { instance, models } = createClassInstance();

      await instance.moderateComment('comment-id', { pinned: false }, options);

      sinon.assert.notCalled(models.Comment.findOne);
      sinon.assert.calledOnceWithExactly(
        models.Comment.edit,
        { pinned_at: null },
        { id: 'comment-id', require: true, ...options },
      );
    });

    it('clears pinned_at when deleting a comment', async function () {
      const { instance, models } = createClassInstance();

      await instance.moderateComment('comment-id', { status: 'deleted' }, options);

      sinon.assert.calledOnceWithExactly(
        models.Comment.edit,
        { status: 'deleted', pinned_at: null },
        { id: 'comment-id', require: true, ...options },
      );
    });
  });

  describe('commentOnPost', function () {
    const options = { context: { member: { id: 'member-id' } } };

    it('rejects after saving the comment when author notification fails, without emitting the member comment event', async function () {
      const { instance, models, eventBus } = createClassInstance();
      const failure = new Error('Mail unavailable');
      instance.emails.notifyPostAuthors = sinon.stub().rejects(failure);

      await assert.rejects(
        () => instance.commentOnPost('post-id', 'member-id', '<p>Comment</p>', options),
        (error) => error === failure,
      );

      sinon.assert.calledOnce(models.Comment.add);
      sinon.assert.notCalled(eventBus.emit);
      sinon.assert.notCalled(models.Comment.findOne);
    });

    it('notifies the post authors and emits the member comment event for a member comment', async function () {
      const { instance, models, eventBus, eventBusLogger } = createClassInstance();
      const { emit } = eventBus;
      const savedComment = { id: 'comment-id' };
      models.Comment.findOne.resolves(savedComment);
      instance.emails.notifyPostAuthors = sinon.stub().resolves();

      const comment = await instance.commentOnPost(
        'post-id',
        'member-id',
        '<p>Comment</p>',
        options,
      );

      assert.equal(comment, savedComment);
      sinon.assert.calledOnce(instance.emails.notifyPostAuthors);
      assert.equal(instance.emails.notifyPostAuthors.firstCall.args[0].id, 'comment-id');
      sinon.assert.calledOnce(emit);
      assert.equal(emit.firstCall.args.length, 2);
      assert.equal(emit.firstCall.args[0], MemberCommentEvent);
      const emittedPayload = emit.firstCall.args[1];
      assert.equal(emittedPayload.memberId, 'member-id');
      assert.equal(emittedPayload.postId, 'post-id');
      assert.equal(emittedPayload.commentId, 'comment-id');
      assert.ok(emittedPayload.timestamp instanceof Date);
      sinon.assert.notCalled(eventBusLogger.warn);
      sinon.assert.calledOnceWithExactly(
        models.Comment.findOne,
        { id: 'comment-id' },
        { ...options, require: true },
      );
    });

    it('skips notifications for an internal context and still emits the member comment event', async function () {
      const { instance, models, eventBus, eventBusLogger } = createClassInstance();
      const { emit } = eventBus;
      instance.emails.notifyPostAuthors = sinon.stub().resolves();

      await instance.commentOnPost('post-id', 'member-id', '<p>Comment</p>', {
        context: { internal: true },
      });

      sinon.assert.notCalled(instance.emails.notifyPostAuthors);
      sinon.assert.calledOnce(emit);
      assert.equal(emit.firstCall.args.length, 2);
      assert.equal(emit.firstCall.args[0], MemberCommentEvent);
      const emittedPayload = emit.firstCall.args[1];
      assert.equal(emittedPayload.memberId, 'member-id');
      assert.equal(emittedPayload.postId, 'post-id');
      assert.equal(emittedPayload.commentId, 'comment-id');
      assert.ok(emittedPayload.timestamp instanceof Date);
      sinon.assert.notCalled(eventBusLogger.warn);
      sinon.assert.calledOnceWithExactly(
        models.Comment.findOne,
        { id: 'comment-id' },
        { context: { internal: true }, require: true },
      );
    });
  });

  describe('getComments', function () {
    it('preserves net score ordering', async function () {
      const { instance, models } = createClassInstance();

      await instance.getComments({ order: 'count__net_score desc, created_at desc' });

      sinon.assert.calledWith(
        models.Comment.findPage,
        sinon.match({
          order: 'count__net_score desc, created_at desc',
        }),
      );
    });
  });

  describe('getAdminAllComments', function () {
    it('loads dislike counts for admin moderation', async function () {
      const { instance, models } = createClassInstance();

      await instance.getAdminAllComments({
        includeNested: true,
        order: 'created_at desc',
      });

      sinon.assert.calledWith(
        models.Comment.findPage,
        sinon.match({
          withRelated: sinon.match(
            (value) => value.includes('count.dislikes') && value.includes('count.net_score'),
          ),
        }),
      );
    });
  });
});
