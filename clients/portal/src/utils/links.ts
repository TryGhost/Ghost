import type { MouseEvent } from 'react';

export const interceptAnchorClicks = (event: MouseEvent<HTMLDivElement>) => {
  const { currentTarget, target } = event;
  // Portal renders its terms inside an iframe, so its elements use that window's constructor.
  const view = currentTarget.ownerDocument.defaultView;
  if (view && target instanceof view.Element && currentTarget.contains(target)) {
    const anchor = target.closest('a');

    if (anchor) {
      event.preventDefault();
      window.open(anchor.href, '_blank');
    }
  }
};

// A link in Portal's frame can't navigate the site page when the site sits in a
// sandboxed frame, so a plain click navigates from the site page itself
export const openInSitePage = (event: MouseEvent<HTMLAnchorElement>) => {
  if (
    event.defaultPrevented ||
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  ) {
    return;
  }
  event.preventDefault();
  window.location.href = event.currentTarget.href;
};
