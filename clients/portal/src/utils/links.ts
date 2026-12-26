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
