import React from 'react';
import type { Member } from './types/member';
import type { Newsletter } from './types/site';

export type PortalContext = {
  site: {
    title?: string;
    url?: string;
    icon?: string | null;
    portal_button?: boolean;
    portal_button_icon?: string | null;
    portal_button_style?: string;
    portal_button_signup_text?: string | null;
    members_signup_access?: string;
    newsletters?: Newsletter[];
    editor_default_email_recipients?: string | null;
    comments_enabled?: 'off' | 'all' | 'paid' | boolean;
  };
  member: {
    avatar_image?: string | null;
    email?: string;
    newsletters?: unknown[];
    email_suppression?: Exclude<Member['email_suppression'], undefined>;
  } | null;
  offers?: unknown[];
  action: string;
  actionErrorMessage?: string | null;
  lastPage?: string | null;
  brandColor: string;
  pageData?: (Record<string, unknown> & { direct?: boolean }) | null | undefined;
  doAction: (action: string, data?: unknown) => unknown;
  dir?: string;
  showPopup?: boolean;
  notification?: object | null;
  scrollbarWidth?: number;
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
