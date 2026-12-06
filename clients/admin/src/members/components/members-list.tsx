import MembersListItem from './members-list-item';
import {
  LoadMoreButton,
  useInfiniteVirtualScroll,
  useScrollRestoration,
  useVirtualListWindow,
} from '@/shared/virtual-list';
import { type Member } from '@tryghost/admin-x-framework/api/members';
import {
  MembersTableColGroup,
  MembersTableHeader,
  PinnedMemberHeader,
} from './member-table-chrome';
import { Table, TableBody, TableCell, TableRow } from '@tryghost/shade/components';
import { usePageChrome } from '@tryghost/shade/page-templates';
import { buildMemberDetailPath } from '@/members/member-detail-hash';
import { forwardRef, useEffect, useMemo, useRef, useState } from 'react';
import { useFeatureFlag } from '@tryghost/admin-x-framework/hooks';
import { useNavigate } from '@tryghost/admin-x-framework';
import { getMemberTableLayout, getMemberTableLayoutStyles } from './member-table-layout';
import type { MemberActiveColumn } from '@/members/member-query-params';
import type { RefObject } from 'react';

const SpacerRow = ({ height }: { height: number }) => (
  <tr aria-hidden="true" style={{ height }}>
    <td colSpan={999} />
  </tr>
);

const PlaceholderRow = forwardRef<HTMLTableRowElement>(function PlaceholderRow(props, ref) {
  return (
    <TableRow ref={ref} {...props} aria-hidden="true">
      <TableCell className="h-[72px] px-4 py-3" colSpan={999}>
        <div
          className="h-full animate-pulse rounded-md bg-muted"
          data-testid="loading-placeholder"
        />
      </TableCell>
    </TableRow>
  );
});

interface MembersListProps {
  items: Member[];
  totalItems: number;
  backPath?: string;
  hasNextPage?: boolean;
  isFetchingNextPage?: boolean;
  fetchNextPage: () => void;
  isLoading?: boolean;
  showEmailOpenRate?: boolean;
  activeColumns: MemberActiveColumn[];
  timezone: string;
  pageHeaderRef?: RefObject<HTMLElement | null>;
  onRowClick?: (memberId: string) => void;
}

function MembersList({
  items,
  totalItems,
  backPath,
  hasNextPage,
  isFetchingNextPage,
  fetchNextPage,
  isLoading,
  showEmailOpenRate = true,
  activeColumns,
  timezone,
  pageHeaderRef,
  onRowClick,
}: MembersListProps) {
  const { largeTitles } = usePageChrome();
  const admin7Mobile = useFeatureFlag('admin7Mobile');
  const parentRef = useRef<HTMLDivElement>(null);
  const stickyHeaderRef = useRef<HTMLTableSectionElement>(null);
  const scrollingMemberHeaderRef = useRef<HTMLTableCellElement>(null);
  const headerScrollRef = useRef<HTMLDivElement>(null);
  const horizontalScrollRef = useRef<HTMLDivElement>(null);
  const [stickyColumnWidth, setStickyColumnWidth] = useState(0);
  const [stickyTop, setStickyTop] = useState(0);
  const [showPinnedEdge, setShowPinnedEdge] = useState(false);
  const { visibleItemCount, canLoadMore, loadMore } = useVirtualListWindow(totalItems);
  const layout = useMemo(() => {
    return getMemberTableLayout({
      showEmailOpenRate,
      activeColumnCount: activeColumns.length,
    });
  }, [activeColumns.length, showEmailOpenRate]);
  const { tableStyle, columnStyles } = useMemo(() => getMemberTableLayoutStyles(layout), [layout]);

  useScrollRestoration({ parentRef, isLoading, resetOnNavigation: true });

  useEffect(() => {
    const scrollElement = horizontalScrollRef.current;

    if (!scrollElement) {
      return;
    }

    const updatePinnedEdge = () => {
      const scrollLeft = scrollElement.scrollLeft;
      setShowPinnedEdge(scrollLeft > 0);

      if (headerScrollRef.current) {
        headerScrollRef.current.scrollLeft = scrollLeft;
      }
    };

    updatePinnedEdge();
    scrollElement.addEventListener('scroll', updatePinnedEdge, { passive: true });
    window.addEventListener('resize', updatePinnedEdge);

    return () => {
      scrollElement.removeEventListener('scroll', updatePinnedEdge);
      window.removeEventListener('resize', updatePinnedEdge);
    };
  }, [activeColumns.length, items.length, showEmailOpenRate]);

  useEffect(() => {
    const pageHeader = pageHeaderRef?.current;
    const stickyHeader = stickyHeaderRef.current;
    const scrollingMemberHeader = scrollingMemberHeaderRef.current;

    if (!pageHeader || !stickyHeader || !scrollingMemberHeader) {
      setStickyColumnWidth(0);
      setStickyTop(0);
      return;
    }

    const initialPaddingBottom = pageHeader.style.paddingBottom;
    const initialMarginBottom = pageHeader.style.marginBottom;
    let basePaddingBottom = parseFloat(getComputedStyle(pageHeader).paddingBottom) || 0;
    let baseMarginBottom = parseFloat(getComputedStyle(pageHeader).marginBottom) || 0;

    const resetHeaderSpacing = () => {
      if (initialPaddingBottom) {
        pageHeader.style.setProperty('padding-bottom', initialPaddingBottom);
      } else {
        pageHeader.style.removeProperty('padding-bottom');
      }
      if (initialMarginBottom) {
        pageHeader.style.setProperty('margin-bottom', initialMarginBottom);
      } else {
        pageHeader.style.removeProperty('margin-bottom');
      }
    };

    const updateStickyPosition = () => {
      const isDesktop = window.matchMedia(
        admin7Mobile ? '(min-width: 1440px)' : '(min-width: 1024px)',
      ).matches;
      if (!isDesktop) {
        resetHeaderSpacing();
        setStickyColumnWidth(0);
        setStickyTop(0);
        return;
      }

      // Under a large title, read the header's own spacing afresh each time:
      // it changes after mount as the header switches to its large-title layout.
      if (largeTitles) {
        resetHeaderSpacing();
        basePaddingBottom = parseFloat(getComputedStyle(pageHeader).paddingBottom) || 0;
        baseMarginBottom = parseFloat(getComputedStyle(pageHeader).marginBottom) || 0;
      }
      const stickyHeaderHeight = stickyHeader.getBoundingClientRect().height;
      const memberHeaderWidth = scrollingMemberHeader.getBoundingClientRect().width;
      pageHeader.style.setProperty(
        'padding-bottom',
        `${basePaddingBottom + stickyHeaderHeight}px`,
        'important',
      );
      pageHeader.style.setProperty(
        'margin-bottom',
        `${baseMarginBottom - stickyHeaderHeight}px`,
        'important',
      );
      const pageHeaderHeight = pageHeader.getBoundingClientRect().height;

      setStickyColumnWidth(memberHeaderWidth);
      setStickyTop(Math.max(pageHeaderHeight - stickyHeaderHeight, 0));
    };

    updateStickyPosition();

    const resizeObserver = new ResizeObserver(() => {
      updateStickyPosition();
    });

    resizeObserver.observe(pageHeader);
    resizeObserver.observe(stickyHeader);
    resizeObserver.observe(scrollingMemberHeader);
    // The header can switch to its large-title layout without changing size,
    // which the resize observer alone would miss.
    const mutationObserver = largeTitles ? new MutationObserver(updateStickyPosition) : undefined;
    mutationObserver?.observe(pageHeader, {
      attributeFilter: ['class', 'data-large-title-header'],
    });
    window.addEventListener('resize', updateStickyPosition);

    return () => {
      resetHeaderSpacing();
      resizeObserver.disconnect();
      mutationObserver?.disconnect();
      window.removeEventListener('resize', updateStickyPosition);
    };
  }, [activeColumns.length, admin7Mobile, largeTitles, pageHeaderRef, showEmailOpenRate]);

  const { visibleItems, spaceBefore, spaceAfter } = useInfiniteVirtualScroll({
    items,
    totalItems: visibleItemCount,
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
    parentRef,
    estimateSize: () => 72, // Approximate row height
  });

  const navigate = useNavigate();

  const handleRowClick = (memberId: string) => {
    if (onRowClick) {
      onRowClick(memberId);
    } else {
      navigate(buildMemberDetailPath(memberId, backPath));
    }
  };

  return (
    <div
      ref={parentRef}
      className="w-full min-w-0"
      // Pins its own column labels beneath the page header, rather than Shade's
      data-table-labels={largeTitles ? 'pinned' : undefined}
      data-testid="members-list-scroll-root"
    >
      <div
        className="sticky z-[50] hidden overflow-visible bg-transparent in-data-[admin7-mobile=false]:lg:block in-data-[admin7-mobile=true]:min-[1440px]:block"
        style={{ top: `calc(${stickyTop}px + var(--list-page-header-top, 0px))` }}
      >
        <div className="relative">
          <PinnedMemberHeader
            columnStyle={stickyColumnWidth > 0 ? { width: stickyColumnWidth } : columnStyles.member}
            showPinnedEdge={showPinnedEdge}
          />
          <div
            ref={headerScrollRef}
            className="w-full overflow-hidden"
            style={
              stickyColumnWidth > 0
                ? { clipPath: `inset(0 0 0 ${stickyColumnWidth}px)` }
                : undefined
            }
          >
            <Table
              aria-hidden="true"
              className="w-full border-collapse in-data-[admin7-mobile=false]:lg:w-[var(--members-table-width)] in-data-[admin7-mobile=false]:lg:min-w-[var(--members-table-min-width)] in-data-[admin7-mobile=false]:lg:table-fixed in-data-[admin7-mobile=true]:min-[1440px]:w-[var(--members-table-width)] in-data-[admin7-mobile=true]:min-[1440px]:min-w-[var(--members-table-min-width)] in-data-[admin7-mobile=true]:min-[1440px]:table-fixed"
              style={tableStyle}
            >
              <MembersTableColGroup
                activeColumns={activeColumns}
                columnStyles={columnStyles}
                showEmailOpenRate={showEmailOpenRate}
              />
              <MembersTableHeader
                activeColumns={activeColumns}
                columnStyles={columnStyles}
                headerRef={stickyHeaderRef}
                memberHeaderRef={scrollingMemberHeaderRef}
                showEmailOpenRate={showEmailOpenRate}
              />
            </Table>
          </div>
        </div>
      </div>

      <div
        ref={horizontalScrollRef}
        className="-mx-4 w-auto overflow-x-auto overflow-y-hidden px-4"
      >
        <Table
          className="w-full border-collapse max-sm:table-fixed in-data-[admin7-mobile=false]:sm:max-lg:table-auto in-data-[admin7-mobile=true]:sm:max-lg:table-auto in-data-[admin7-mobile=false]:lg:w-[var(--members-table-width)] in-data-[admin7-mobile=false]:lg:min-w-[var(--members-table-min-width)] in-data-[admin7-mobile=false]:lg:table-fixed in-data-[admin7-mobile=true]:lg:max-[1440px]:table-auto in-data-[admin7-mobile=true]:min-[1440px]:w-[var(--members-table-width)] in-data-[admin7-mobile=true]:min-[1440px]:min-w-[var(--members-table-min-width)] in-data-[admin7-mobile=true]:min-[1440px]:table-fixed"
          data-testid="members-list"
          style={tableStyle}
        >
          <MembersTableColGroup
            activeColumns={activeColumns}
            columnStyles={columnStyles}
            showEmailOpenRate={showEmailOpenRate}
          />
          <MembersTableHeader
            activeColumns={activeColumns}
            className="in-data-[admin7-mobile=false]:lg:h-0 in-data-[admin7-mobile=false]:lg:overflow-hidden in-data-[admin7-mobile=true]:min-[1440px]:h-0 in-data-[admin7-mobile=true]:min-[1440px]:overflow-hidden in-data-[admin7-mobile=false]:lg:[&_th]:pointer-events-none in-data-[admin7-mobile=false]:lg:[&_th]:h-0 in-data-[admin7-mobile=false]:lg:[&_th]:border-0 in-data-[admin7-mobile=false]:lg:[&_th]:p-0 in-data-[admin7-mobile=false]:lg:[&_th]:text-[0px] in-data-[admin7-mobile=false]:lg:[&_th]:leading-none in-data-[admin7-mobile=false]:lg:[&_th]:opacity-0 in-data-[admin7-mobile=true]:min-[1440px]:[&_th]:pointer-events-none in-data-[admin7-mobile=true]:min-[1440px]:[&_th]:h-0 in-data-[admin7-mobile=true]:min-[1440px]:[&_th]:border-0 in-data-[admin7-mobile=true]:min-[1440px]:[&_th]:p-0 in-data-[admin7-mobile=true]:min-[1440px]:[&_th]:text-[0px] in-data-[admin7-mobile=true]:min-[1440px]:[&_th]:leading-none in-data-[admin7-mobile=true]:min-[1440px]:[&_th]:opacity-0 in-data-[admin7-mobile=false]:lg:[&_tr]:h-0 in-data-[admin7-mobile=false]:lg:[&_tr]:border-0 in-data-[admin7-mobile=true]:min-[1440px]:[&_tr]:h-0 in-data-[admin7-mobile=true]:min-[1440px]:[&_tr]:border-0"
            columnStyles={columnStyles}
            showEmailOpenRate={showEmailOpenRate}
          />
          <TableBody>
            <SpacerRow height={spaceBefore} />
            {visibleItems.map(({ key, virtualItem, item, props }) => {
              const shouldRenderPlaceholder = virtualItem.index > items.length - 1;

              if (shouldRenderPlaceholder) {
                return <PlaceholderRow key={key} {...props} />;
              }

              return (
                <MembersListItem
                  key={key}
                  {...props}
                  activeColumns={activeColumns}
                  backPath={backPath}
                  columnStyles={columnStyles}
                  item={item}
                  showEmailOpenRate={showEmailOpenRate}
                  showPinnedEdge={showPinnedEdge}
                  timezone={timezone}
                  onClick={handleRowClick}
                />
              );
            })}
            <SpacerRow height={spaceAfter} />
          </TableBody>
        </Table>
      </div>

      {canLoadMore && <LoadMoreButton isLoading={isFetchingNextPage} onClick={loadMore} />}
    </div>
  );
}

export default MembersList;
