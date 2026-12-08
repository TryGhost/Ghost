import sinon from 'sinon';
import { registerInInitServices } from '../../../core/register-event-subscribers';
import {
  EmailSuppressedEvent,
  type EmailSuppressedEventPayload,
} from '../../../core/shared/events/email-suppressed-event';
import {
  MemberCommentEvent,
  type MemberCommentEventPayload,
} from '../../../core/shared/events/member-comment-event';
import {
  MemberLinkClickEvent,
  type MemberLinkClickEventPayload,
} from '../../../core/shared/events/member-link-click-event';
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

  it('registers EmailSuppressedEvent and forwards the original payload to membersApi', async function () {
    const { deps, eventBus, logger } = createInitServicesDeps();

    registerInInitServices(deps);

    const payload: EmailSuppressedEventPayload = {
      emailAddress: 'member@example.com',
      emailId: 'email-1',
      reason: 'bounce',
      timestamp: new Date('2026-01-01T00:00:00.000Z'),
    };
    eventBus.emit(EmailSuppressedEvent, payload);
    await eventBus.forTests().allSettled();

    sinon.assert.notCalled(logger.warn);
    sinon.assert.calledOnceWithExactly(
      deps.membersApi.handleEmailSuppressed as sinon.SinonStub,
      sinon.match.same(payload),
    );
  });

  it('registers MemberLinkClickEvent and forwards the original payload to lastSeenAtUpdater', async function () {
    const { deps, eventBus, logger } = createInitServicesDeps();

    registerInInitServices(deps);

    const payload: MemberLinkClickEventPayload = {
      memberId: 'member-1',
      memberLastSeenAt: null,
      linkId: 'link-1',
      timestamp: new Date('2026-01-01T00:00:00.000Z'),
    };
    eventBus.emit(MemberLinkClickEvent, payload);
    await eventBus.forTests().allSettled();

    sinon.assert.notCalled(logger.warn);
    sinon.assert.calledOnceWithExactly(
      deps.lastSeenAtUpdater.handleMemberLinkClick as sinon.SinonStub,
      sinon.match.same(payload),
    );
  });
});
