import sinon from 'sinon';
import { registerInInitServices } from '../../../core/register-event-subscribers';
import {
  MemberCommentEvent,
  type MemberCommentEventPayload,
} from '../../../core/shared/events/member-comment-event';
import { createInitServicesDeps } from '../../utils/register-event-subscribers';

describe('register-event-subscribers (initServices)', function () {
  afterEach(function () {
    sinon.restore();
  });

  it('registers MemberCommentEvent and forwards the original payload to lastSeenAtUpdater', async function () {
    const { deps, eventBus, logger } = createInitServicesDeps();

    registerInInitServices(deps);

    const payload: MemberCommentEventPayload = {
      memberId: 'member-1',
      postId: 'post-1',
      commentId: 'comment-1',
      timestamp: new Date('2026-01-01T00:00:00.000Z'),
    };
    eventBus.emit(MemberCommentEvent, payload);
    await eventBus.forTests().allSettled();

    sinon.assert.notCalled(logger.warn);
    sinon.assert.calledOnceWithExactly(
      deps.lastSeenAtUpdater.handleMemberComment as sinon.SinonStub,
      sinon.match.same(payload),
    );
  });
});
