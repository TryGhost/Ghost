import { useEffect, useState } from 'react';

const FADE_HEIGHT = 48;

/**
 * Fades out the rows at the bottom of a sidebar while there are more to scroll to. It is drawn at the
 * bottom of the nearest positioned element, over the scroller.
 */
export function SidebarScrollFade({ scroller }: { scroller: HTMLElement | null }) {
  const [remainingScroll, setRemainingScroll] = useState(0);

  useEffect(() => {
    if (!scroller) {
      return;
    }

    const update = () => {
      setRemainingScroll(
        Math.max(0, scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight),
      );
    };
    // What is in the scroller is watched too, as a list that opens changes its height frame by frame.
    const resizeObserver = new ResizeObserver(update);
    const observe = () => {
      [scroller, ...scroller.children].forEach((element) => resizeObserver.observe(element));
      update();
    };
    const mutationObserver = new MutationObserver(observe);

    observe();
    scroller.addEventListener('scroll', update, { passive: true });
    mutationObserver.observe(scroller, { childList: true, subtree: true });

    return () => {
      scroller.removeEventListener('scroll', update);
      mutationObserver.disconnect();
      resizeObserver.disconnect();
    };
  }, [scroller]);

  if (remainingScroll <= 1) {
    return null;
  }

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-x-0 bottom-0 z-10 h-12 bg-gradient-to-t from-sidebar to-transparent"
      data-slot="sidebar-scroll-fade"
      style={{ opacity: Math.min(1, remainingScroll / FADE_HEIGHT) }}
    />
  );
}
