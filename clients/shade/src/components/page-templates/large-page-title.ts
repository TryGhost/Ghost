import { createContext, useContext, useEffect, useState } from 'react';

export interface PageChrome {
  /**
   * List pages show their title large above a sticky header that takes it
   * over as the page scrolls (ListPage). The app turns it on where its layout
   * has room for it, e.g. on desktop.
   */
  largeTitles: boolean;
}

const PageChromeContext = createContext<PageChrome>({ largeTitles: false });

/** Sets the page chrome for the page templates below it. */
export const PageChromeProvider = PageChromeContext.Provider;

export function usePageChrome(): PageChrome {
  return useContext(PageChromeContext);
}

/*
 * The header's own top padding under a large title. Its first row sits 32px
 * above a separator at rest and settles 8px down as the header sticks
 * (styles.css), to 24px both above and below it; the
 * header's height never changes.
 */
const LARGE_TITLE_HEADER_PADDING = 16;

/**
 * How far the sticky header is pulled up over the large title, so the row it
 * starts with sits level with the title.
 */
export const LARGE_TITLE_HEADER_OVERLAP = `calc(var(--list-page-title-size) * 0.575 + ${LARGE_TITLE_HEADER_PADDING}px + var(--control-height) / 2)`;

function scrollParent(element: HTMLElement): HTMLElement | null {
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    if (/(auto|scroll)/.test(getComputedStyle(parent).overflowY)) {
      return parent;
    }
  }
  return null;
}

/**
 * Whether the page has scrolled past a marker (where the sticky header sits
 * at rest, so it has stuck). Re-renders only as that flips. Attach `markerRef`
 * to the marker.
 */
export function useScrolledPast() {
  const [marker, markerRef] = useState<HTMLElement | null>(null);
  const [scrolledPast, setScrolledPast] = useState(false);

  useEffect(() => {
    if (!marker || typeof IntersectionObserver === 'undefined') {
      setScrolledPast(false);
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        const rootTop = entry.rootBounds?.top ?? 0;
        setScrolledPast(!entry.isIntersecting && entry.boundingClientRect.top < rootTop);
      },
      { root: scrollParent(marker) },
    );
    observer.observe(marker);
    return () => observer.disconnect();
  }, [marker]);

  return { scrolledPast, markerRef };
}
