import type { LastSeenAtUpdaterEventHandlers } from './server/services/members-events/event-handlers';
import type { GhostEventBus } from './site-dependencies';
import { MemberCommentEvent } from './shared/events/member-comment-event';

export interface RegisterInInitServicesDependencies {
  eventBus: GhostEventBus;
  lastSeenAtUpdater: LastSeenAtUpdaterEventHandlers;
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
}: RegisterInInitServicesDependencies): void {
  eventBus.register(MemberCommentEvent, (event) => lastSeenAtUpdater.handleMemberComment(event));
}
