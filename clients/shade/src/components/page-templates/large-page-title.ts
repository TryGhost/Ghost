import { createContext, useContext, useLayoutEffect, useState } from 'react';

export interface PageChrome {
  /**
   * Enable responsive list titles where the layout allows them, e.g. on desktop.
   */
  largeTitles: boolean;
}

const PageChromeContext = createContext<PageChrome>({ largeTitles: false });

/** Sets the page chrome for the page templates below it. */
export const PageChromeProvider = PageChromeContext.Provider;

export function usePageChrome(): PageChrome {
  return useContext(PageChromeContext);
}

function scrollParent(element: HTMLElement): HTMLElement | null {
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    if (/(auto|scroll)/.test(getComputedStyle(parent).overflowY)) {
      return parent;
    }
  }
  return null;
}

// A marker touching the edge still intersects. Leave 11px of margin
// so the first whole pixel outside the observer is 12px of scroll.
const SCROLL_MARGIN = 11;

/** Condense the title after the first 12px of scrolling. */
export function usePageTitleScroll() {
  const [marker, markerRef] = useState<HTMLElement | null>(null);
  const [condensed, setCondensed] = useState(false);
  const [ready, setReady] = useState(false);

  useLayoutEffect(() => {
    if (!marker || typeof IntersectionObserver === 'undefined') {
      setCondensed(false);
      setReady(false);
      return;
    }

    // Measure before paint when restoring a scrolled page.
    const root = scrollParent(marker);
    const measure = () => {
      const rootTop = root?.getBoundingClientRect().top ?? 0;
      setCondensed(rootTop - marker.getBoundingClientRect().top > SCROLL_MARGIN);
    };
    measure();

    const intersection = new IntersectionObserver(
      () => {
        measure();
        // Animate only after the initial layout has been observed.
        setReady(true);
      },
      { root, rootMargin: `${SCROLL_MARGIN}px 0px 0px` },
    );
    intersection.observe(marker);
    return () => intersection.disconnect();
  }, [marker]);

  return { condensed, ready, markerRef };
}
