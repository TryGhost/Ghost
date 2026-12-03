// Portal renders inside an iframe, whose nodes are not instances of this window's Element, so instanceof would miss them
const isElement = (target: EventTarget): target is Element =>
  'nodeType' in target && target.nodeType === 1;

export const interceptAnchorClicks = (e: React.MouseEvent<HTMLElement>) => {
  const target = e.target;
  if (isElement(target) && e.currentTarget.contains(target)) {
    const anchor = target.closest('a');

    if (anchor) {
      e.preventDefault();
      window.open(anchor.href, '_blank');
    }
  }
};
