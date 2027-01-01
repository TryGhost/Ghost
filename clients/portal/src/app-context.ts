import React from 'react';

type PortalContext = {
  site: {
    title?: string;
    icon?: string | null;
    portal_button?: boolean;
    portal_button_icon?: string | null;
    portal_button_style?: string;
    portal_button_signup_text?: string | null;
  };
  member: { avatar_image?: string | null; email?: string; newsletters?: unknown[] } | null;
  offers: unknown[];
  action: string;
  actionErrorMessage: string | null;
  lastPage: string | null;
  brandColor: string;
  pageData?: (Record<string, unknown> & { direct?: boolean }) | null | undefined;
  doAction: (action: string, data?: unknown) => unknown;
  dir: string;
  locale?: string;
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
