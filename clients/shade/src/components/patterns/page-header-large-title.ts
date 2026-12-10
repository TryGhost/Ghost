import { createContext, useLayoutEffect } from 'react';

export interface PageHeaderLargeTitle {
  /** Where the title renders large, above the page's header; null until it has mounted. */
  slot: HTMLElement | null;
  /** Called by a title as it mounts; returns its unregister. */
  registerTitle: () => () => void;
}

/**
 * Provided by a page template showing its title large (ListPage, with large
 * titles on): PageHeader.Title then renders large into the slot as well as
 * small in the header, which takes over as the page scrolls. Without it, the
 * title renders as usual.
 */
export const PageHeaderLargeTitleContext = createContext<PageHeaderLargeTitle | null>(null);

/** Fit the large title in the space the header row leaves beside its actions. */
function fitListTitle(title: HTMLElement, compactTitle: HTMLElement, column: HTMLElement) {
  title.style.removeProperty('--title-wrap-width');
  const naturalWidth = title.offsetWidth;
  if (naturalWidth === 0) {
    return;
  }

  const compactFontSize = parseFloat(getComputedStyle(compactTitle).fontSize);
  const largeFontSize = parseFloat(getComputedStyle(title).fontSize);
  const minimumScale = compactFontSize / largeFontSize;

  // The compact title's width can move wide actions to the next row. Measure
  // the available space after the header has laid out those actions.
  column.style.setProperty('--compact-title-width', `${naturalWidth * minimumScale}px`);
  const availableWidth = column.clientWidth;
  if (availableWidth === 0) {
    return;
  }

  const scale = Math.min(1, Math.max(minimumScale, availableWidth / naturalWidth));
  title.style.setProperty('--title-scale', String(scale));
  if (naturalWidth * scale > availableWidth) {
    // Wrapping happens before the CSS scale is applied.
    title.style.setProperty('--title-wrap-width', `${availableWidth / scale}px`);
  }
}

export function useListTitleFit(title: HTMLElement | null, compactTitle: HTMLElement | null) {
  useLayoutEffect(() => {
    if (!title || !compactTitle) {
      return;
    }
    const column = compactTitle.closest<HTMLElement>('[data-page-header="left"]');
    if (!column) {
      return;
    }
    const fit = () => fitListTitle(title, compactTitle, column);
    fit();
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(fit);
    observer?.observe(column);
    observer?.observe(title);
    const changes = new MutationObserver(fit);
    changes.observe(title, { subtree: true, childList: true, characterData: true });
    const fonts = title.ownerDocument.fonts;
    fonts?.addEventListener('loadingdone', fit);
    return () => {
      column.style.removeProperty('--compact-title-width');
      changes.disconnect();
      observer?.disconnect();
      fonts?.removeEventListener('loadingdone', fit);
    };
  }, [title, compactTitle]);
}
