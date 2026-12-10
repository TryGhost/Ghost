import { useEffect, useLayoutEffect, useState, type RefObject } from 'react';

import { usePageChrome, type PageChrome } from '@/lib/page-chrome';
import { ADMIN_FRAME_BEZEL } from '@/components/ui/floating-sidebar-metrics';

export { PageChromeProvider, usePageChrome, type PageChrome } from '@/lib/page-chrome';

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
    const view = element.ownerDocument.defaultView!;
    const tokens = getComputedStyle(element);
    const desktopGutterBreakpoint = parseFloat(tokens.getPropertyValue('--breakpoint-lg'));
    const wideColumnBreakpoint = parseFloat(tokens.getPropertyValue('--breakpoint-page-wide'));

    const updateGrid = () => {
      // Both widths include the scrollbar. Add the frame bezels when comparing
      // with Admin's window breakpoints, but exclude them when sizing the title.
      const paneWidth = pane?.clientWidth ?? view.innerWidth;
      const gridWidth = paneWidth + 2 * ADMIN_FRAME_BEZEL;
      element.style.setProperty('--list-viewport-width', `${paneWidth}px`);
      element.toggleAttribute('data-list-mobile-gutter', gridWidth < desktopGutterBreakpoint);
      element.toggleAttribute('data-list-wide-column', gridWidth >= wideColumnBreakpoint);
    };
    updateGrid();
    // A framed app measures its window. Its document height can change as a title wraps.
    const observer =
      pane && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateGrid) : undefined;
    if (pane && observer) {
      observer.observe(pane);
    } else {
      view.addEventListener('resize', updateGrid);
    }
    return () => {
      observer?.disconnect();
      view.removeEventListener('resize', updateGrid);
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
 * Drives the sticky header's background and row position in browsers without
 * scroll-driven animations. Progress runs from 0 to 1 as the marker leaves
 * the scroller. Updating the CSS variable avoids a render on every scroll.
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
    const scroller = root ?? marker.ownerDocument;
    scroller.addEventListener('scroll', schedule, { passive: true });
    const resizeObserver = new ResizeObserver(schedule);
    resizeObserver.observe(root ?? marker.ownerDocument.documentElement);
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
