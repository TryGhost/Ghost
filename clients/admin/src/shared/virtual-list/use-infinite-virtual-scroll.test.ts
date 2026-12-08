import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';

import { useInfiniteVirtualScroll } from './use-infinite-virtual-scroll';

// react-virtual needs a ResizeObserver; the no-op mock installed by the global
// test setup (test-utils/setup.ts) covers it.

function createParentRef() {
  const scrollElement = document.createElement('div');
  const parentElement = document.createElement('div');
  scrollElement.appendChild(parentElement);
  document.body.appendChild(scrollElement);

  // jsdom reports zero dimensions, so give the virtualizer a measurable
  // viewport to compute a visible range from. react-virtual reads
  // clientWidth/clientHeight (offsetWidth/offsetHeight before 3.19).
  Object.defineProperty(scrollElement, 'clientWidth', { configurable: true, value: 400 });
  Object.defineProperty(scrollElement, 'clientHeight', { configurable: true, value: 600 });

  return {
    scrollElement,
    parentRef: { current: parentElement } as React.RefObject<HTMLElement>,
  };
}

describe('useInfiniteVirtualScroll', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('virtualizes only a window of the total rows', () => {
    const { scrollElement, parentRef } = createParentRef();
    const items = Array.from({ length: 50 }, (_, index) => ({ id: index }));

    const { result } = renderHook(() =>
      useInfiniteVirtualScroll({
        items,
        totalItems: 50,
        parentRef,
        hasNextPage: false,
        isFetchingNextPage: false,
        fetchNextPage: vi.fn(),
        getScrollElement: () => scrollElement,
      }),
    );

    expect(result.current.visibleItems.length).toBeGreaterThan(0);
    expect(result.current.visibleItems.length).toBeLessThan(50);
    expect(result.current.visibleItems[0].item).toEqual({ id: 0 });
  });

  it('accounts for content above the rows without changing their total spacer height', () => {
    const { parentRef, scrollElement } = createParentRef();
    const { result } = renderHook(() =>
      useInfiniteVirtualScroll({
        items: Array.from({ length: 50 }, (_, id) => ({ id })),
        totalItems: 50,
        parentRef,
        scrollMargin: 400,
        fetchNextPage: vi.fn(),
        estimateSize: () => 100,
        getScrollElement: () => scrollElement,
      }),
    );
    const { visibleItems, spaceBefore, spaceAfter } = result.current;
    expect(visibleItems[0].virtualItem.start).toBe(400);
    expect(spaceBefore).toBe(0);
    expect(
      spaceBefore +
        visibleItems.reduce((height, item) => height + item.virtualItem.size, 0) +
        spaceAfter,
    ).toBe(5000);
  });

  it('fetches the next page when trailing placeholder rows (rows without data) render', () => {
    const { scrollElement, parentRef } = createParentRef();
    const fetchNextPage = vi.fn();

    renderHook(() =>
      useInfiniteVirtualScroll({
        items: [],
        totalItems: 20,
        parentRef,
        hasNextPage: true,
        isFetchingNextPage: false,
        fetchNextPage,
        getScrollElement: () => scrollElement,
      }),
    );

    expect(fetchNextPage).toHaveBeenCalledTimes(1);
  });

  it('does not fetch the next page when there is no next page', () => {
    const { scrollElement, parentRef } = createParentRef();
    const fetchNextPage = vi.fn();

    renderHook(() =>
      useInfiniteVirtualScroll({
        items: [],
        totalItems: 20,
        parentRef,
        hasNextPage: false,
        isFetchingNextPage: false,
        fetchNextPage,
        getScrollElement: () => scrollElement,
      }),
    );

    expect(fetchNextPage).not.toHaveBeenCalled();
  });

  it('does not fetch the next page while a fetch is already in flight', () => {
    const { scrollElement, parentRef } = createParentRef();
    const fetchNextPage = vi.fn();

    renderHook(() =>
      useInfiniteVirtualScroll({
        items: [],
        totalItems: 20,
        parentRef,
        hasNextPage: true,
        isFetchingNextPage: true,
        fetchNextPage,
        getScrollElement: () => scrollElement,
      }),
    );

    expect(fetchNextPage).not.toHaveBeenCalled();
  });
});
