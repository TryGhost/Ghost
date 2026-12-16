import type { Member } from './member';
import type { PageData, PageName } from './navigation';
import type { Notification, PopupNotification } from './notification';
import type { Offer } from './offer';
import type { Site } from './site';
import type { InboxLinks } from '../utils/api';
import type { MemberCustomField } from '../utils/custom-fields';

/** The App component's state. */
export type AppState = {
  /** Null until init finishes. */
  site: Site | null;
  member: Member | null | undefined;
  customFields: MemberCustomField[];
  offers: Offer[] | undefined;
  /** Any string the preview URL names; the context's `page` is always a known page. */
  page: string | null | undefined;
  pageQuery?: string | undefined;
  pageData?: PageData | null | undefined;
  lastPage: PageName | null | undefined;
  showPopup: boolean | undefined;
  /**
   * The last action and how it went, such as `signin:running` or `signup:failed`. Some actions
   * report under another name (`updateNewsletterPref:success`), and it resets to `''`.
   */
  action: string;
  actionErrorMessage: string | null;
  /** The site's refusal of each input it refused on the last save, by the input's name. */
  fieldErrors: Record<string, string>;
  initStatus: 'running' | 'success' | 'failed';
  notification: Notification | null | undefined;
  notificationSequence: number | undefined;
  popupNotification?: PopupNotification | null | undefined;
  customSiteUrl: string | undefined;
  locale: string | undefined;
  dir?: 'ltr' | 'rtl';
  scrollbarWidth: number;
  reloadOnPopupClose?: boolean;
  otcRef?: string;
  inboxLinks?: InboxLinks | undefined;
};
