import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useState,
  type RefObject,
} from 'react';

import { ADMIN_FRAME_BEZEL } from '@/components/ui/floating-sidebar-metrics';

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

const LARGE_PAGE_TITLES: PageChrome = { largeTitles: true };

/** Measure the Admin pane or the app window before the page is painted. */
export function useResponsivePageChrome(
  surface: RefObject<HTMLElement | null>,
  enabled: boolean,
  pageViewport?: RefObject<HTMLElement | null>,
) {
  const inherited = usePageChrome();

  useLayoutEffect(() => {
    const element = surface.current;
    if (!element || !enabled) {
      return;
    }
    const pane = pageViewport?.current;
    const doc = element.ownerDocument;
    const tokens = getComputedStyle(element);
    const desktopGutterBreakpoint = parseFloat(tokens.getPropertyValue('--breakpoint-lg'));
    const wideColumnBreakpoint = parseFloat(tokens.getPropertyValue('--breakpoint-page-wide'));

    const updateGrid = () => {
      // Both widths include the scrollbar. Add the frame bezels when comparing
      // with Admin's window breakpoints, but exclude them when sizing the title.
      const paneWidth = pane?.clientWidth ?? doc.defaultView!.innerWidth;
      const gridWidth = paneWidth + 2 * ADMIN_FRAME_BEZEL;
      element.style.setProperty('--list-viewport-width', `${paneWidth}px`);
      element.toggleAttribute('data-list-mobile-gutter', gridWidth < desktopGutterBreakpoint);
      element.toggleAttribute('data-list-wide-column', gridWidth >= wideColumnBreakpoint);
    };
    updateGrid();
    const observer =
      typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(updateGrid);
    observer?.observe(pane ?? doc.documentElement);
    return () => {
      observer?.disconnect();
      element.style.removeProperty('--list-viewport-width');
      element.removeAttribute('data-list-mobile-gutter');
      element.removeAttribute('data-list-wide-column');
    };
  }, [surface, enabled, pageViewport]);

  return enabled ? LARGE_PAGE_TITLES : inherited;
}

function scrollParent(element: HTMLElement): HTMLElement | null {
  const doc = element.ownerDocument;
  const root = doc.documentElement;
  for (
    let parent = element.parentElement;
    parent && parent !== root;
    parent = parent.parentElement
  ) {
    if (/(auto|scroll)/.test(getComputedStyle(parent).overflowY)) {
      // The body's overflow propagates to the viewport when the root has visible overflow.
      if (
        parent === doc.scrollingElement ||
        (parent === doc.body && getComputedStyle(root).overflow === 'visible')
      ) {
        return null;
      }
      return parent;
    }
  }
  return null;
}

/**
 * Hands the large title over to the sticky header as the page scrolls, by the
 * scroll position across the marker's height (styles.css). Where the browser
 * ties animations to scrolling itself (scroll-driven animations), it does so
 * in step with the scroll and this does nothing; elsewhere it sets
 * `--large-title-condense` on the list page, from 0 to 1, each frame the page
 * scrolls, directly on the element so scrolling doesn't re-render. Attach
 * `markerRef` to the handover's marker.
 */
export function useLargeTitleCondense() {
  const [marker, markerRef] = useState<HTMLElement | null>(null);

  useEffect(() => {
    const root = marker && scrollParent(marker);
    const host = marker?.closest<HTMLElement>('[data-large-title-host]');
    if (
      !marker ||
      !host ||
      typeof ResizeObserver === 'undefined' ||
      (typeof CSS !== 'undefined' && CSS.supports?.('animation-timeline: view()'))
    ) {
      return;
    }
    let frame = 0;
    const update = () => {
      frame = 0;
      const bounds = marker.getBoundingClientRect();
      const past = (root?.getBoundingClientRect().top ?? 0) - bounds.top;
      const progress = Math.min(1, Math.max(0, past / Math.max(1, bounds.height)));
      host.style.setProperty('--large-title-condense', progress.toFixed(3));
    };
    const schedule = () => {
      if (!frame) {
        frame = requestAnimationFrame(update);
      }
    };
    update();
    // Standalone app pages scroll the document.
    const scroller = root ?? window;
    scroller.addEventListener('scroll', schedule, { passive: true });
    const resizeObserver = new ResizeObserver(schedule);
    resizeObserver.observe(root ?? document.documentElement);
    // The title slot can resize when navigation pins, even on a short page.
    resizeObserver.observe(marker.parentElement!, { box: 'border-box' });
    return () => {
      scroller.removeEventListener('scroll', schedule);
      resizeObserver.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [marker]);

  return { markerRef };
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
