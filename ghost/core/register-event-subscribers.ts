import type { Knex } from 'knex';
import type { OnUpdated } from './server/lib/changes';
import type { LastSeenAtUpdaterEventHandlers } from './server/services/members-events/event-handlers';
import type { MembersApiEventHandlers } from './server/services/members/members-api/event-handlers';
import type { OnSegmentUpdated } from './server/services/segments/changes';
import {
  SegmentAddedEvent,
  SegmentDeletedEvent,
  SegmentEditedEvent,
} from './server/services/segments/events';
import type { GhostEventBus } from './site-dependencies';
import { EmailSuppressedEvent } from './shared/events/email-suppressed-event';
import { MemberCommentEvent } from './shared/events/member-comment-event';
import type { RequestContext } from './shared/request-context';

export interface RegisterInInitCoreDependencies {
  eventBus: GhostEventBus;
  recordSegmentChanges: OnSegmentUpdated;
}

export interface RegisterInInitServicesDependencies {
  eventBus: GhostEventBus;
  lastSeenAtUpdater: LastSeenAtUpdaterEventHandlers;
  membersApi: MembersApiEventHandlers;
}

/**
 * Makes an `inTransaction` handler of a function that is told of changes. Such a function
 * needs a request context, and an emit may give none, so it is then told that nobody made the
 * request.
 */
function withDefaultContext<Change>(onUpdated: OnUpdated<Change>) {
  return (trx: Knex.Transaction, context: RequestContext | undefined, change: Change) =>
    onUpdated(trx, context ?? { actor: null }, change);
}

/**
 * Registers typed event subscribers that need only what `initCore` has ready.
 *
 * `boot.js` calls this at the end of `initCore`, so a subscriber registered here hears every
 * event emitted from `initServices` onwards.
 */
export function registerInInitCore({
  eventBus,
  recordSegmentChanges,
}: RegisterInInitCoreDependencies): void {
  const recordSegmentHistory = withDefaultContext(recordSegmentChanges);
  for (const segmentEvent of [SegmentAddedEvent, SegmentEditedEvent, SegmentDeletedEvent]) {
    eventBus.register(segmentEvent, { inTransaction: [recordSegmentHistory] });
  }
}

/**
 * Registers typed event subscribers that belong to services initialized in `initServices`.
 *
 * `boot.js` calls this after every service's `init()` has finished. A subscriber registered
 * here misses any event emitted earlier in `initServices`, so check whether the event is
 * emitted during boot before registering its subscriber here.
 */
export function registerInInitServices({
  eventBus,
  lastSeenAtUpdater,
  membersApi,
}: RegisterInInitServicesDependencies): void {
  eventBus.register(EmailSuppressedEvent, {
    afterCommit: [(event) => membersApi.handleEmailSuppressed(event)],
  });

  eventBus.register(MemberCommentEvent, {
    afterCommit: [(event) => lastSeenAtUpdater.handleMemberComment(event)],
  });
}
