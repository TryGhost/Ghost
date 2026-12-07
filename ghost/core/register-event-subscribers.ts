import type { LastSeenAtUpdaterEventHandlers } from './server/services/members-events/event-handlers';
import type { MembersApiEventHandlers } from './server/services/members/members-api/event-handlers';
import type { GhostEventBus } from './site-dependencies';
import { EmailSuppressedEvent } from './shared/events/email-suppressed-event';
import { MemberCommentEvent } from './shared/events/member-comment-event';

export interface RegisterInInitCoreDependencies {
  eventBus: GhostEventBus;
}

export interface RegisterInInitServicesDependencies {
  eventBus: GhostEventBus;
  lastSeenAtUpdater: LastSeenAtUpdaterEventHandlers;
  membersApi: MembersApiEventHandlers;
}

/**
 * Registers typed event subscribers that need only what `initCore` has ready.
 *
 * `boot.js` calls this at the end of `initCore`, so a subscriber registered here hears every
 * event emitted from `initServices` onwards.
 */
export function registerInInitCore(_deps: RegisterInInitCoreDependencies): void {
  // No subscribers yet.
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
