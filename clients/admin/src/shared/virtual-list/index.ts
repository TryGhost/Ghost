// Midpoint of --list-table-row-height for unmounted rows. The virtualizer
// measures each mounted row and observes changes in its actual height.
export const INLINE_ROW_ESTIMATE = 64;

export { useInfiniteVirtualScroll } from './use-infinite-virtual-scroll';
export type {
  InfiniteQueryResultLike,
  UseInfiniteVirtualScrollOptions,
  VirtualScrollItem,
} from './use-infinite-virtual-scroll';

export { useVirtualListWindow } from './use-virtual-list-window';
export type {
  UseVirtualListWindowOptions,
  UseVirtualListWindowResult,
} from './use-virtual-list-window';

export { useScrollRestoration } from './use-scroll-restoration';

export { LoadMoreButton } from './load-more-button';
export type { LoadMoreButtonProps } from './load-more-button';

export { getListReturnNavigationState } from './list-return-state';
