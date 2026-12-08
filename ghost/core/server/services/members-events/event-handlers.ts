import type { MemberCommentEventPayload } from '../../../shared/events/member-comment-event';
import type { MemberLinkClickEventPayload } from '../../../shared/events/member-link-click-event';

/** The typed events `LastSeenAtUpdater` handles. Boot registers each method as a subscriber. */
export interface LastSeenAtUpdaterEventHandlers {
  handleMemberComment(event: MemberCommentEventPayload): Promise<void>;
  handleMemberLinkClick(event: MemberLinkClickEventPayload): Promise<void>;
}
