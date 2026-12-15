import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { keepPreviousData } from '@tanstack/react-query';
import { useBrowseMembersInfinite } from '@tryghost/admin-x-framework/api/members';
import { useFeatureFlag } from '@tryghost/admin-x-framework/hooks';
import { useLocation } from '@tryghost/admin-x-framework';
import { Button, EmptyIndicator, LoadingIndicator } from '@tryghost/shade/components';
import { FilterBar, PageHeader, useMobileFilters } from '@tryghost/shade/patterns';
import { Box, Container } from '@tryghost/shade/primitives';
import { ListPage, usePageChrome } from '@tryghost/shade/page-templates';
import { LucideIcon, cn, formatNumber } from '@tryghost/shade/utils';
import { useDebouncedCallback } from 'use-debounce';
import MembersFilters from './components/members-filters';
import MembersHeaderSearch from './components/members-header-search';
import MembersList from './components/members-list';
import MultipleActiveSubscriptionsBanner from './components/multiple-active-subscriptions-banner';
import { useMultipleActiveSubscriptionsCount } from './hooks/use-multiple-active-subscriptions-count';
import type { UseMembersFilterStateReturn } from './hooks/use-members-filter-state';
import type { MembersPageSettings } from './hooks/use-members-page-settings';
import { buildMemberListSearchParams, getMemberActiveColumns } from './member-query-params';
import {
  MembersScreenContext,
  type MembersScreenState,
  useMembersScreen,
} from './members-screen-context';
import { shouldShowMembersLoading } from './members-view-state';

const SEARCH_DEBOUNCE_MS = 250;

interface MembersScreenProps {
  settings: MembersPageSettings;
  filterState: UseMembersFilterStateReturn;
  children: React.ReactNode;
}

export function MembersScreen({ settings, filterState, children }: MembersScreenProps) {
  const { largeTitles } = usePageChrome();
  const admin7Design = useFeatureFlag('admin7Design');
  const { filters, nql, listFilter, search, setSearch, setFilters, clearAll, hasFilterOrSearch } =
    filterState;
  const [mobileFilterBar, setMobileFilterBar] = useState<HTMLDivElement | null>(null);
  const headerRef = useRef<HTMLDivElement | null>(null);

  const [isMobileSearchOpen, setMobileSearchOpen] = useState(search.length > 0);
  const [isMobileSearchOpenedByUser, setMobileSearchOpenedByUser] = useState(false);
  const [searchInput, setSearchInput] = useState(search);
  const commitSearch = useDebouncedCallback((value: string) => {
    setSearch(value);
  }, SEARCH_DEBOUNCE_MS);

  const [syncedSearch, setSyncedSearch] = useState(search);
  if (search !== syncedSearch) {
    setSyncedSearch(search);
    setSearchInput(search);
    if (search) {
      setMobileSearchOpen(true);
    }
  }

  useEffect(() => {
    commitSearch.cancel();
  }, [search, commitSearch]);

  const multipleActiveSubscriptions = useMultipleActiveSubscriptionsCount({
    enabled: settings.hasStripeEnabled,
  });

  const searchParams = useMemo(
    () => buildMemberListSearchParams({ filters, nql: listFilter, search }),
    [filters, listFilter, search],
  );
  const query = useBrowseMembersInfinite({ searchParams, placeholderData: keepPreviousData });
  const { refetch } = query;

  const state: MembersScreenState = {
    settings,
    headerRef,
    filters: { filters, nql, listFilter, search, hasFilterOrSearch, setFilters, clearAll },
    list: {
      query,
      members: query.data?.members,
      total: query.data?.meta?.pagination?.total ?? 0,
      // Keep selection and open action dialogs mounted during background refreshes.
      // Placeholder rows belong to the previous filter and must stay hidden.
      isLoading: admin7Design
        ? query.isLoading || query.isPlaceholderData
        : shouldShowMembersLoading({
            isFetching: query.isFetching,
            isFetchingNextPage: query.isFetchingNextPage,
          }),
      isError: query.isError,
      refetch: () => void refetch(),
    },
    search: {
      input: searchInput,
      onChange: (value) => {
        setSearchInput(value);
        commitSearch(value);
      },
      reset: () => {
        commitSearch.cancel();
        setSearchInput('');
      },
      isMobileOpen: isMobileSearchOpen,
      isMobileOpenedByUser: isMobileSearchOpenedByUser,
      toggleMobile: () => {
        if (isMobileSearchOpen) {
          setMobileSearchOpen(false);
          setMobileSearchOpenedByUser(false);
          return;
        }
        setMobileSearchOpenedByUser(true);
        setMobileSearchOpen(true);
      },
    },
    multipleActiveSubscriptions: {
      count: multipleActiveSubscriptions.count,
      hasResolvedCount: multipleActiveSubscriptions.hasResolvedCount,
    },
    mobileFilterBar,
    setMobileFilterBar,
  };

  return (
    <MembersScreenContext.Provider value={state}>
      <Box className="size-full">
        <Container className="relative flex h-full flex-col" size="page">
          <ListPage
            className={cn(
              largeTitles && '[&_[data-testid=members-list-scroll-root]>div:first-child_th]:h-11',
            )}
            data-testid="members-page"
          >
            {children}
          </ListPage>
        </Container>
      </Box>
    </MembersScreenContext.Provider>
  );
}

function MembersScreenHeader({ children }: { children: React.ReactNode }) {
  const { headerRef } = useMembersScreen();
  const setHeaderContentRef = useCallback(
    (node: HTMLDivElement | null) => {
      headerRef.current = node?.closest<HTMLDivElement>('[data-list-page="header"]') ?? null;
    },
    [headerRef],
  );

  return (
    <ListPage.Header className="py-4 max-sm:pt-5! sidebar:py-5">
      <div ref={setHeaderContentRef} className="flex flex-col gap-4 sidebar:gap-6">
        {children}
      </div>
    </ListPage.Header>
  );
}

MembersScreen.Header = MembersScreenHeader;
MembersScreen.Body = ListPage.Body;

export function MembersCount() {
  const { list } = useMembersScreen();

  if (list.isLoading || list.total === 0) {
    return null;
  }

  return (
    <PageHeader.Count className="hidden sm:inline">{formatNumber(list.total)}</PageHeader.Count>
  );
}

export function MembersSearch() {
  const { search } = useMembersScreen();

  return (
    <>
      <Box className="hidden lg:flex">
        <MembersHeaderSearch search={search.input} collapsible onSearchChange={search.onChange} />
      </Box>
      <PageHeader.Action
        aria-expanded={search.isMobileOpen}
        className="lg:hidden"
        label={search.isMobileOpen ? 'Hide member search' : 'Show member search'}
        iconOnly
        onClick={search.toggleMobile}
      >
        <LucideIcon.Search />
      </PageHeader.Action>
    </>
  );
}

export function MembersMobileSearchRow() {
  const { search } = useMembersScreen();

  if (!search.isMobileOpen) {
    return null;
  }

  return (
    <Box className="w-full lg:hidden">
      <MembersHeaderSearch
        ariaLabel="Search members mobile"
        autoFocus={search.isMobileOpenedByUser}
        search={search.input}
        onSearchChange={search.onChange}
      />
    </Box>
  );
}

interface MembersFilterControlsProps {
  sheetClear?: React.ComponentProps<typeof MembersFilters>['sheetClear'];
  children?: React.ReactNode;
}

export function MembersFilterButton({ sheetClear, children }: MembersFilterControlsProps) {
  const { filters, mobileFilterBar, multipleActiveSubscriptions } = useMembersScreen();

  return (
    <MembersFilters
      filters={filters.filters}
      mobileBarContainer={mobileFilterBar}
      multipleActiveSubscriptionsCount={multipleActiveSubscriptions.count}
      sheetClear={sheetClear}
      onFiltersChange={filters.setFilters}
    >
      {children}
    </MembersFilters>
  );
}

export function MembersFilterBar({ sheetClear, children }: MembersFilterControlsProps) {
  const mobileFilters = useMobileFilters();
  const { filters, setMobileFilterBar, multipleActiveSubscriptions } = useMembersScreen();

  if (mobileFilters) {
    return filters.filters.length > 0 ? <div ref={setMobileFilterBar} /> : null;
  }

  return (
    <FilterBar className="flex-col gap-4 sidebar:gap-6 lg:flex-row lg:items-center lg:gap-6">
      <MembersFilters
        filters={filters.filters}
        multipleActiveSubscriptionsCount={multipleActiveSubscriptions.count}
        sheetClear={sheetClear}
        onFiltersChange={filters.setFilters}
      >
        {children}
      </MembersFilters>
      {filters.filters.length === 0 && React.Children.toArray(children).length > 0 && (
        <FilterBar.Actions data-testid="members-filter-actions" gap="sm">
          {children}
        </FilterBar.Actions>
      )}
    </FilterBar>
  );
}

export function MembersSubscriptionsBanner() {
  const { settings, filters, multipleActiveSubscriptions } = useMembersScreen();

  if (!settings.hasStripeEnabled) {
    return null;
  }

  return (
    <MultipleActiveSubscriptionsBanner
      count={multipleActiveSubscriptions.count}
      hasResolvedCount={multipleActiveSubscriptions.hasResolvedCount}
      nql={filters.listFilter}
      search={filters.search}
    />
  );
}

export function MembersResults({ children }: { children: React.ReactNode }) {
  const location = useLocation();
  const { settings, list, filters, headerRef } = useMembersScreen();
  const { query } = list;
  const activeColumns = useMemo(
    () => getMemberActiveColumns(filters.filters, { customFields: settings.customFields }),
    [filters.filters, settings.customFields],
  );

  if (list.isLoading) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <LoadingIndicator size="lg" />
      </div>
    );
  }

  if (list.isError) {
    return (
      <div className="mb-16 flex flex-1 flex-col items-center justify-center">
        <h2 className="mb-2 text-xl font-medium">Error loading members</h2>
        <p className="mb-4 text-muted-foreground">Please reload the page to try again</p>
        <Button onClick={() => window.location.reload()}>Reload page</Button>
      </div>
    );
  }

  if (!list.members?.length) {
    return children;
  }

  return (
    <MembersList
      activeColumns={activeColumns}
      backPath={`${location.pathname}${location.search}`}
      fetchNextPage={() => void query.fetchNextPage()}
      hasNextPage={query.hasNextPage}
      isFetchingNextPage={query.isFetchingNextPage}
      isLoading={query.isFetching && !query.isFetchingNextPage}
      items={list.members}
      pageHeaderRef={headerRef}
      showEmailOpenRate={settings.emailAnalyticsEnabled}
      timezone={settings.timezone}
      totalItems={list.total}
    />
  );
}

export function NoMatchingMembers() {
  const { search, filters } = useMembersScreen();

  return (
    <div className="flex flex-1 flex-col items-center justify-center">
      <EmptyIndicator
        actions={
          <Button
            variant="outline"
            onClick={() => {
              search.reset();
              filters.clearAll({ replace: false });
            }}
          >
            Show all members
          </Button>
        }
        title="No matching members found."
      >
        <LucideIcon.Users />
      </EmptyIndicator>
    </div>
  );
}
