export function getListPageContentStart(root: HTMLElement) {
  // Part of the list gutter moves into the safe area when navigation unpins.
  // Its content edge stays continuous through that change of padding.
  const list = Array.from(root.querySelectorAll<HTMLElement>('[data-list-page=list-page]')).find(
    (page) => page.getClientRects().length > 0 && getComputedStyle(page).visibility === 'visible',
  );
  return list && list.getBoundingClientRect().left + parseFloat(getComputedStyle(list).paddingLeft);
}
