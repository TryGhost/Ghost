const assert = require('node:assert/strict');
const sinon = require('sinon');
const { parseFilter } = require('../../../../../core/server/lib/filters');
const FeedbackRepository = require('../../../../../core/server/services/audience-feedback/feedback-repository');

describe('FeedbackRepository', function () {
  const postId = '634fc3901e0a291855d8b135';

  function createRepository(findPage) {
    return new FeedbackRepository({
      Member: {},
      Post: {},
      MemberFeedback: { findPage },
      Feedback: class Feedback {},
    });
  }

  it('loads the related member when requested', async function () {
    const findPage = sinon.stub().resolves({ data: [], meta: {} });
    const repository = createRepository(findPage);

    await repository.getForPost(postId, { withMember: true });

    const { filter, ...findOptions } = findPage.firstCall.args[0];
    assert.deepEqual(filter.node, parseFilter(`post_id:'${postId}'`));
    assert.deepEqual(findOptions, {
      limit: 10,
      page: 1,
      order: 'created_at DESC',
      withRelated: ['member'],
    });
  });

  it('does not load the related member by default', async function () {
    const findPage = sinon.stub().resolves({ data: [], meta: {} });
    const repository = createRepository(findPage);

    await repository.getForPost(postId);

    const { filter, ...findOptions } = findPage.firstCall.args[0];
    assert.deepEqual(filter.node, parseFilter(`post_id:'${postId}'`));
    assert.deepEqual(findOptions, {
      limit: 10,
      page: 1,
      order: 'created_at DESC',
    });
  });
});
