import { useLayoutEffect, useRef } from 'react';

const MOVE = { duration: 400, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' };
// Starts once what's below has all but cleared the rows, so the two don't overlap.
const FADE = { duration: 300, delay: 160, easing: 'ease-out', fill: 'backwards' } as const;

/**
 * Softens the arrival of a sidebar menu whose rows load after the sidebar is drawn. The menu takes
 * its place at once, everything below moves down from where it was, and the rows fade in. Only
 * opacity and transforms are animated, which stay smooth while the page is busy loading.
 */
export function useLateArrival(menuId: string, loaded: boolean) {
  const arrived = useRef(loaded);

  useLayoutEffect(() => {
    if (!loaded || arrived.current) {
      return;
    }
    arrived.current = true;

    const menu = document.getElementById(menuId);
    if (!menu || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      return;
    }

    // Scrolled past the menu, the browser keeps what's in view where it is, unless it is measured.
    const scroller = menu.closest('[data-sidebar=content]');
    if (!scroller || menu.getBoundingClientRect().top < scroller.getBoundingClientRect().top) {
      return;
    }

    const below: Element[] = [];
    for (
      let element: Element | null = menu;
      element && element !== scroller;
      element = element.parentElement
    ) {
      for (let next = element.nextElementSibling; next; next = next.nextElementSibling) {
        below.push(next);
      }
    }

    const tops = () => below.map((element) => element.getBoundingClientRect().top);
    const after = tops();
    menu.style.display = 'none';
    const before = tops();
    menu.style.display = '';

    menu.animate([{ opacity: 0 }, { opacity: 1 }], FADE);
    below.forEach((element, index) => {
      const from = `translateY(${before[index] - after[index]}px)`;
      element.animate([{ transform: from }, { transform: 'none' }], MOVE);
    });
  }, [menuId, loaded]);
}
