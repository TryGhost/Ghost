export type NotificationStatus = 'success' | 'error' | 'warning';

/**
 * A notification's text: a plain string, or a bold title over a subtitle (as
 * `getGiftRedemptionErrorMessage` returns). `NotificationText` renders both.
 */
export type NotificationMessage = null | string | { title?: string; subtitle?: string };

/** A notification shown over the page, as `createNotification` makes it. */
export type Notification = {
  type: string;
  status: NotificationStatus;
  autoHide: boolean;
  closeable: boolean;
  duration: number;
  message: NotificationMessage;
  count: number;
};

/** A notification shown inside the popup, as `createPopupNotification` makes it. */
export type PopupNotification = {
  type: string;
  status: NotificationStatus;
  autoHide: boolean;
  closeable: boolean | undefined;
  duration: number;
  meta: { error?: unknown };
  /** Missing when an action failed in a way no handler caught. */
  message: string | undefined;
  count: number;
};
