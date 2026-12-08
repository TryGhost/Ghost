import type { LastSeenAtUpdaterEventHandlers } from './server/services/members-events/event-handlers';
import type { MembersApiEventHandlers } from './server/services/members/members-api/event-handlers';
import type { GhostEventBus } from './site-dependencies';
import { EmailSuppressedEvent } from './shared/events/email-suppressed-event';
import { MemberCommentEvent } from './shared/events/member-comment-event';
import { MemberLinkClickEvent } from './shared/events/member-link-click-event';

export interface RegisterInInitServicesDependencies {
  eventBus: GhostEventBus;
  lastSeenAtUpdater: LastSeenAtUpdaterEventHandlers;
  membersApi: MembersApiEventHandlers;
}

/**
 * Registers typed event subscribers that belong to services initialized in `initServices`.
 *
 * `boot.js` calls this in `initServices` once the subscribers' dependencies have initialized
 * and before jobs start. A subscriber registered here misses any event emitted earlier in
 * boot, so check whether the event is emitted during boot before registering its subscriber here.
 */
export function registerInInitServices({
  eventBus,
  lastSeenAtUpdater,
  membersApi,
}: RegisterInInitServicesDependencies): void {
  eventBus.register(EmailSuppressedEvent, (event) => membersApi.handleEmailSuppressed(event));

  eventBus.register(MemberCommentEvent, (event) => lastSeenAtUpdater.handleMemberComment(event));

  eventBus.register(MemberLinkClickEvent, (event) =>
    lastSeenAtUpdater.handleMemberLinkClick(event),
  );
}
