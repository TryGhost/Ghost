import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Stack } from '@/components/primitives/stack';
import { PageHeaderLargeTitleContext } from '@/components/patterns/page-header-large-title';
import { cn } from '@/lib/utils';
import { useListPageTitle, usePageChrome } from './large-page-title';

type ListPageProps = React.ComponentPropsWithoutRef<'div'>;

/** The list page's large title, for its header: on, and whether to show it compact. */
const ListPageLargeTitleState = createContext<{
  active: boolean;
  condensed: boolean;
  headerRef?: (element: HTMLElement | null) => void;
}>({ active: false, condensed: false });

/**
 * Sticky, full-bleed header stack. Place `PageHeader`, `ViewBar`, and/or
 * `FilterBar` directly inside — they stack with a consistent gap.
 *
 * Full-bleed is achieved by negating the parent's horizontal padding
 * (`-mx-4 lg:-mx-8`) and re-applying it (`px-4 lg:px-8`), so the blurred
 * background spans edge-to-edge while content stays aligned with the body.
 *
 * Pass `sticky={false} blurredBackground={false}` to `PageHeader` when using
 * it here — stickiness and blur are handled by `ListPage.Header` instead.
 */
function ListPageHeader({ className, children, ...rest }: ListPageProps) {
  const { active, condensed, headerRef } = useContext(ListPageLargeTitleState);

  return (
    <Stack
      ref={headerRef}
      className={cn(
        '-mx-4 px-4 lg:-mx-5 lg:px-5',
        'sticky top-[var(--ghost-safe-area-inset-top,0px)] z-50',
        'bg-gradient-to-b from-background via-background/70 to-background/70 backdrop-blur-md',
        'py-5',
        className,
        // Override Admin's page padding and keep the list covered as it scrolls.
        active &&
          'bg-background bg-none! pt-(--list-page-header-padding)! pb-0! backdrop-blur-none!',
      )}
      data-condensed={active && condensed ? '' : undefined}
      data-large-title-header={active ? '' : undefined}
      data-list-page="header"
      gap="lg"
      {...rest}
    >
      {children}
    </Stack>
  );
}

function ListPageBody({ className, children, ...rest }: ListPageProps) {
  return (
    <Stack
      className={cn('min-h-0 min-w-0 grow pb-4 lg:pb-8', className)}
      data-list-page="body"
      gap="none"
      {...rest}
    >
      {children}
    </Stack>
  );
}

type ListPageComponent = React.FC<ListPageProps> & {
  Header: React.FC<ListPageProps>;
  Body: React.FC<ListPageProps>;
};

/**
 * ListPage is the canonical recipe for the **List page** type — the recurring
 * structure used by Members, Tags, Comments, Automations, etc.
 *
 * It is intentionally thin: a vertical Stack with horizontal padding
 * that grows to fill its flex parent. Drop the named slots in as direct children.
 *
 * Composition:
 *  - `<ListPage.Header>` — sticky, blurred, full-bleed chrome band. Place
 *    `PageHeader`, `ViewBar`, and/or `FilterBar` directly inside as siblings.
 *    `FilterBar` hides itself only when it has no children, so mount it
 *    while filters are active (`hasFilters && <FilterBar>…</FilterBar>`).
 *  - `<ListPage.Body>` — grows to fill remaining space. Use `flex-1 flex items-center justify-center`
 *    on the immediate child to vertically center empty/loading states.
 *
 * With large titles on (PageChromeProvider), PageHeader.Title shrinks when
 * the gutter reaches its minimum or the user scrolls 12px. The header keeps
 * its height so the list scrolls smoothly.
 * A separator sits under its first row unless a FilterBar takes its place.
 * A page without a PageHeader.Title keeps the usual header.
 */
const ListPage: ListPageComponent = Object.assign(
  function ListPage({ className, children, style, ...rest }: ListPageProps) {
    const { largeTitles } = usePageChrome();
    const [titles, setTitles] = useState(0);
    const registerTitle = useCallback(() => {
      setTitles((count) => count + 1);
      return () => setTitles((count) => count - 1);
    }, []);
    const active = largeTitles && titles > 0;
    const { mode, ready, markerRef } = useListPageTitle();
    const condensed = mode !== 'expanded';

    // The header's height (it doesn't change under a large title), for the
    // body's table labels to stick beneath it (styles.css). Only large titles
    // stick them, so it's left unset otherwise
    const [host, setHost] = useState<HTMLElement | null>(null);
    const [header, setHeader] = useState<HTMLElement | null>(null);
    useEffect(() => {
      if (!largeTitles || !host || !header || typeof ResizeObserver === 'undefined') {
        return;
      }
      const update = () =>
        host.style.setProperty('--list-page-header-height', `${header.offsetHeight}px`);
      update();
      const observer = new ResizeObserver(update);
      observer.observe(header);
      return () => {
        observer.disconnect();
        host.style.removeProperty('--list-page-header-height');
      };
    }, [largeTitles, host, header]);

    const state = useMemo(() => ({ active, condensed, headerRef: setHeader }), [active, condensed]);

    return (
      <PageHeaderLargeTitleContext.Provider value={largeTitles ? registerTitle : null}>
        <ListPageLargeTitleState.Provider value={state}>
          <Stack
            ref={setHost}
            className={cn('h-full min-h-0 grow px-4 lg:px-6', className)}
            data-large-title-host={largeTitles ? '' : undefined}
            data-list-page="list-page"
            data-title-ready={ready ? '' : undefined}
            gap="none"
            style={style}
            {...rest}
          >
            {active && (
              <div
                ref={markerRef}
                aria-hidden="true"
                className={cn(
                  'h-0 w-[calc(var(--large-title-space)-var(--page-gutter,0px))] shrink-0',
                  // Only reserve space to scroll away if the title can expand.
                  mode !== 'minimum-gutter' && 'mb-(--list-page-title-offset)',
                )}
              />
            )}
            {children}
          </Stack>
        </ListPageLargeTitleState.Provider>
      </PageHeaderLargeTitleContext.Provider>
    );
  },
  {
    Header: ListPageHeader,
    Body: ListPageBody,
  },
);

export { ListPage, ListPageHeader, ListPageBody };
