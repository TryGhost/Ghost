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

/** Use a compact title when the gutter has no room to spare or the list scrolls. */
export function useListPageTitle() {
  const [marker, markerRef] = useState<HTMLElement | null>(null);
  const [mode, setMode] = useState<'expanded' | 'scrolled' | 'minimum-gutter'>('expanded');
  const [ready, setReady] = useState(false);

  useLayoutEffect(() => {
    if (!marker || typeof IntersectionObserver === 'undefined') {
      setReady(false);
      return;
    }

    // The marker spans the extra gutter at the top of the list. Read both
    // dimensions before paint, including when restoring a scrolled page.
    const root = scrollParent(marker);
    const measure = () => {
      const { top, width } = marker.getBoundingClientRect();
      if (width === 0) {
        setMode('minimum-gutter');
        return;
      }
      const rootTop = root?.getBoundingClientRect().top ?? 0;
      setMode(rootTop - top > SCROLL_MARGIN ? 'scrolled' : 'expanded');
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
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    resize?.observe(marker);
    return () => {
      intersection.disconnect();
      resize?.disconnect();
    };
  }, [marker]);

  return { mode, ready, markerRef };
}
