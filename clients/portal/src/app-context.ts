import React from 'react';
import type { Member } from './types/member';
import type { Site } from './types/site';
import type { MemberCustomField } from './utils/custom-fields';
import type { Notification, PopupNotification } from './types/notification';
import type { PageData } from './types/navigation';
import type { Offer } from './types/offer';
import type { GhostApi, InboxLinks } from './utils/api';
import type { DoAction } from './types/portal-action';

export type PortalContext = {
  api?: GhostApi;
  site: Site;
  member: Partial<Member> | null;
  customFields?: MemberCustomField[] | null;
  fieldErrors?: Record<string, string>;
  offers?: Offer[];
  action: string;
  actionErrorMessage?: string | null;
  lastPage?: string | null;
  brandColor: string;
  pageQuery?: string | undefined;
  pageData?: PageData | null | undefined;
  doAction: (action: string, data?: unknown) => ReturnType<DoAction>;
  dir?: string;
  showPopup?: boolean;
  notification?: Partial<Notification> | null;
  popupNotification?: PopupNotification | null;
  scrollbarWidth?: number;
  otcRef?: string | null | undefined;
  inboxLinks?: InboxLinks | undefined;
};

const defaults: PortalContext = {
  site: {},
  member: {},
  offers: [],
  action: '',
  actionErrorMessage: null,
  lastPage: '',
  brandColor: '',
  pageData: {},
  doAction: (action, data) => {
    return { action, data };
  },
  dir: 'ltr',
};

const AppContext = React.createContext<PortalContext>(defaults);

export default AppContext;
