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

/** The normal header row's flex layout reserves the gap and space used by its actions.
 * Fit the large heading into the same column, keeping its natural width for measurement. */
export function useListTitleFit(title: HTMLElement | null, compact: HTMLElement | null) {
  useLayoutEffect(() => {
    const column = compact?.closest<HTMLElement>('[data-page-header="left"]');
    if (!title || !column || !compact) {
      return;
    }
    const fit = () => {
      title.style.removeProperty('--title-wrap-width');
      const natural = title.offsetWidth;
      if (!natural) {
        return;
      }
      const minimum =
        parseFloat(getComputedStyle(compact).fontSize) /
        parseFloat(getComputedStyle(title).fontSize);
      // A short title needs only its own compact width. For long titles keep a
      // readable minimum, so a group of wide actions can wrap to the next row.
      column.style.setProperty('--compact-title-width', `${natural * minimum}px`);
      const room = column.clientWidth;
      if (!room) {
        return;
      }
      const scale = Math.min(1, Math.max(minimum, room / natural));
      if (natural * scale > room) {
        title.style.setProperty('--title-wrap-width', `${room / scale}px`);
      }
      title.style.setProperty('--title-scale', String(scale));
    };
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
  }, [title, compact]);
}
