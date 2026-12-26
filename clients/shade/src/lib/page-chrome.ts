import { createContext, useContext } from 'react';

export interface PageChrome {
  /**
   * List pages show their title large above a sticky header that takes it
   * over as the page scrolls (ListPage). The app turns it on where its layout
   * has room for it, e.g. on desktop.
   */
  largeTitles: boolean;
}

export const COMPACT_PAGE_TITLES: PageChrome = { largeTitles: false };
const PageChromeContext = createContext<PageChrome>(COMPACT_PAGE_TITLES);

/** Sets the page chrome for the page templates below it. */
export const PageChromeProvider = PageChromeContext.Provider;

export function usePageChrome(): PageChrome {
  return useContext(PageChromeContext);
}
