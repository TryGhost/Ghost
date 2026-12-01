import { useMobileFilters } from '@tryghost/shade/patterns';
import MembersActions from './components/members-actions';
import MembersEmptyState from './components/members-empty-state';
import MembersFilters from './components/members-filters';
import MembersHeaderSearch from './components/members-header-search';
import MembersHelpCards from './components/members-help-cards';
import MembersList from './components/members-list';
import MultipleActiveSubscriptionsBanner from './components/multiple-active-subscriptions-banner';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
  Button,
  EmptyIndicator,
  LoadingIndicator,
} from '@tryghost/shade/components';
import { FilterBar, PageHeader } from '@tryghost/shade/patterns';
import { Box, Container } from '@tryghost/shade/primitives';
import { ListPage, usePageChrome } from '@tryghost/shade/page-templates';
import { keepPreviousData } from '@tanstack/react-query';
import { LucideIcon, cn, formatDisplayDate, formatNumber } from '@tryghost/shade/utils';
import { buildMemberListSearchParams, getMemberActiveColumns } from './member-query-params';
import { canBulkDeleteMembers, shouldShowMembersLoading } from './members-view-state';
import {
  checkStripeEnabled,
  getSettingValue,
  useBrowseSettings,
} from '@tryghost/admin-x-framework/api/settings';
import { getSiteTimezone } from '@tryghost/admin-x-framework/utils/get-site-timezone';
import {
  shouldDelayMembersFilterHydration,
  useMembersFilterState,
} from './hooks/use-members-filter-state';
import { useMemberFilterSources } from './hooks/use-member-filter-sources';
import {
  useActiveMemberView,
  useCanChangeMemberViews,
  useMemberViews,
} from './hooks/use-member-views';
import { MemberSegmentActions } from './segments/member-segment-actions';
import { PocControls } from './segments/poc-controls';
import { SEGMENT_PARAM, buildSegmentUrl } from './segments/segment-route';
import { EditSegmentButton } from './segments/edit-segment-button';
import { useSegmentFacts } from './segments/use-segment-facts';
import { useBrowseConfig } from '@tryghost/admin-x-framework/api/config';
import { useBrowseMembersInfinite } from '@tryghost/admin-x-framework/api/members';
import { useDebouncedCallback } from 'use-debounce';
import { Link, useLocation, useNavigate, useSearchParams } from '@tryghost/admin-x-framework';
import { useMultipleActiveSubscriptionsCount } from './hooks/use-multiple-active-subscriptions-count';
import { useIdlePreload } from '@/shared/use-idle-preload';
import { preloadMapAtlas } from './detail/map-atlas';

const SEARCH_DEBOUNCE_MS = 250;
const MEMBERS_HELP_CARDS_LIMIT = 6;

interface MembersPageProps {
  emailAnalyticsEnabled: boolean;
  hasStripeEnabled: boolean;
  membershipsEnabled: boolean;
  timezone: string;
}

const MembersPage: React.FC<MembersPageProps> = ({
  emailAnalyticsEnabled,
  hasStripeEnabled,
  membershipsEnabled,
  timezone,
}) => {
  // Under a large title (admin7Design), a roomier row of column labels
  const { largeTitles } = usePageChrome();
  const mobileFilters = useMobileFilters();
  const [mobileFilterBar, setMobileFilterBar] = useState<HTMLDivElement | null>(null);
  const headerRef = useRef<HTMLDivElement | null>(null);
  const setHeaderContentRef = useCallback((node: HTMLDivElement | null) => {
    headerRef.current = node?.closest('[data-list-page="header"]') as HTMLDivElement | null;
  }, []);
  // Names the custom field columns, and gives the filter catalog the definitions that let a
  // saved filter on a custom field be read precisely. Archived fields are included so a filter
  // on one still shows its values, matching the read-only pill the filter bar renders for it.
  //
  const [filterSearchParams] = useSearchParams();
  const { newsletters, customFields } = useMemberFilterSources(
    filterSearchParams.get('filter') ?? undefined,
  );
  const { filters, nql, search, setFilters, setSearch, hasFilterOrSearch, clearAll } =
    useMembersFilterState(timezone, newsletters, customFields);
  const location = useLocation();
  const navigate = useNavigate();
  const savedViews = useMemberViews();
  const activeView = useActiveMemberView(savedViews, nql);
  // The segment the screen is showing: the one its URL names, so it is still known once its
  // filters are changed, or else the one whose filter is applied, as older links have no id.
  const segmentParam = filterSearchParams.get(SEGMENT_PARAM);
  const appliedFilter = filterSearchParams.get('filter') ?? undefined;
  const viewedSegment = savedViews.find(({ id }) => id === segmentParam) ?? activeView;
  const isSegmentModified = Boolean(viewedSegment && appliedFilter !== viewedSegment.filter);
  const canChangeSegments = useCanChangeMemberViews();
  const factsOf = useSegmentFacts(savedViews);

  // Removing a segment's last filter doesn't leave it: the segment stays open, changed, with the
  // filter bar empty and its Filter button showing. Replacing
  // a segment's only condition is then remove and add, in either order, and the segment is only
  // left on purpose: with Reset, or by opening something else.
  const [showMobileSearch, setShowMobileSearch] = useState(search.length > 0);
  const [mobileSearchOpenedByUser, setMobileSearchOpenedByUser] = useState(false);
  const [searchInput, setSearchInput] = useState(search);
  const commitSearch = useDebouncedCallback((value: string) => {
    setSearch(value);
  }, SEARCH_DEBOUNCE_MS);

  // Fetched once at page level so the banner, and both filter bar instances,
  // share a single request per visit and always agree on the count.
  const {
    count: multipleActiveSubscriptionsCount,
    hasResolvedCount: hasResolvedMultipleActiveSubscriptionsCount,
  } = useMultipleActiveSubscriptionsCount({ enabled: hasStripeEnabled });

  const activeColumns = useMemo(() => {
    return getMemberActiveColumns(filters, { customFields });
  }, [filters, customFields]);

  const canBulkDelete = useMemo(() => {
    return canBulkDeleteMembers(filters, nql);
  }, [filters, nql]);

  const searchParams = useMemo(() => {
    return buildMemberListSearchParams({
      filters,
      nql,
      search,
    });
  }, [filters, nql, search]);

  const { data, isError, isFetching, isFetchingNextPage, refetch, fetchNextPage, hasNextPage } =
    useBrowseMembersInfinite({
      searchParams,
      placeholderData: keepPreviousData,
    });

  const shouldShowLoading = shouldShowMembersLoading({
    isFetching,
    isFetchingNextPage,
  });

  const totalMembers = data?.meta?.pagination?.total ?? 0;
  const hasFilters = filters.length > 0;

  const shouldShowMobileSearchRow = showMobileSearch;
  const segmentWithoutFilters = Boolean(viewedSegment) && !hasFilters;
  const shouldShowFiltersRow = hasFilters || segmentWithoutFilters;
  const shouldShowMemberControls = hasFilterOrSearch || totalMembers > 0;
  const shouldShowMembersHelpCards =
    !hasFilterOrSearch && !shouldShowLoading && !isError && totalMembers < MEMBERS_HELP_CARDS_LIMIT;

  // Keep the input in sync with the committed search whenever it changes for
  // any reason other than typing (browser back/forward, "Show all members",
  // saved views), and drop any pending commit so the new value wins instead
  // of being overwritten by a stale keystroke.
  useEffect(() => {
    setSearchInput(search);
    commitSearch.cancel();
    if (search) {
      setShowMobileSearch(true);
    }
  }, [search, commitSearch]);

  const handleSearchChange = (value: string) => {
    setSearchInput(value);
    commitSearch(value);
  };

  const handleMobileSearchToggle = () => {
    if (showMobileSearch) {
      setShowMobileSearch(false);
      setMobileSearchOpenedByUser(false);
      return;
    }

    setMobileSearchOpenedByUser(true);
    setShowMobileSearch(true);
  };

  // The filters and their actions are the bar's two items, side by side at every width, with
  // the actions at the top right as they have always been. The bar was set to stack below `lg`,
  // which did nothing while it had one item and would now drop the actions under the filters.
  const filtersClassName = 'flex-row items-start gap-4';
  const handleShowAllMembers = () => {
    commitSearch.cancel();
    setSearchInput('');
    // Showing every member leaves the segment: clearing its filters alone would keep it open,
    // with none.
    if (segmentParam) {
      navigate('/members');
      return;
    }
    clearAll({ replace: false });
  };

  // Save segment, or Save changes, shows only once there is something to save: a filter with a
  // value, which is when the list is filtered at all. An unchanged segment has nothing beside its
  // filters: it is renamed and deleted from Edit segment in the header, and the bar only offers
  // what to do with filters that changed. A segment whose last filter was removed has Reset.
  const showsSegmentActions = Boolean(nql) && (!viewedSegment || isSegmentModified);
  const segmentActions = showsSegmentActions ? (
    <MemberSegmentActions
      filter={nql ?? ''}
      isModified={isSegmentModified}
      segment={viewedSegment}
      onOpenSegment={(segment) => navigate(buildSegmentUrl(segment))}
    />
  ) : undefined;

  // While a segment's filters are changed, the bar's clear button puts them back instead. An
  // unchanged segment has none: its filters are the segment, and leaving it is how to stop
  // seeing them.
  const clearAction =
    viewedSegment && isSegmentModified
      ? { label: 'Reset', onSelect: () => navigate(buildSegmentUrl(viewedSegment)) }
      : viewedSegment
        ? null
        : undefined;

  // What the header says about the segment being shown: who made it, and when. What uses it is
  // said where it matters, when the segment is about to be changed or deleted.
  // Both read the same way, "Created 25 Nov by Ada", and the second is the latest change, so it
  // says so.
  const segmentFacts = viewedSegment ? factsOf(viewedSegment.id) : null;
  const dated = (what: string, at: string | undefined, by: string | undefined) =>
    at && `${what} ${formatDisplayDate(at, timezone)}${by ? ` by ${by}` : ''}`;
  const segmentMeta = [
    dated('Created', segmentFacts?.createdAt, segmentFacts?.createdBy),
    dated('Last edited', segmentFacts?.editedAt, segmentFacts?.editedBy),
  ]
    .filter(Boolean)
    .join(' · ');

  // Under a large title (Admin 7), the header is pulled up beside the title, which is drawn
  // above it, and its own title is a small stand-in. The header lets its actions drop to a row of
  // their own when they don't fit beside its title, but it only knows the stand-in's width. The
  // stand-in takes the large title's width here, name, count and the line under them, so the
  // actions drop below a long segment name as they do below "Members", instead of lying over it.
  useLayoutEffect(() => {
    const header = headerRef.current;
    const left = header?.querySelector<HTMLElement>('[data-page-header="left"]');
    const row = left?.parentElement;
    const largeTitle = header
      ?.closest('[data-list-page="list-page"]')
      ?.querySelector<HTMLElement>('[data-page-header="large-title"]');
    if (!largeTitles || !left || !row || !largeTitle) {
      return;
    }
    const parts = () =>
      largeTitle.querySelectorAll<HTMLElement>(
        '[data-testid="members-title"], [data-page-header="count"], [data-page-header="meta"]',
      );
    const measure = () => {
      const start = largeTitle.getBoundingClientRect().left;
      let end = start;
      for (const part of parts()) {
        // The text's own extent, not its box: the line under the title fills the row.
        const range = document.createRange();
        range.selectNodeContents(part);
        end = Math.max(end, range.getBoundingClientRect().right);
      }
      left.style.minWidth = `${Math.ceil(Math.min(end - start, row.clientWidth))}px`;
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(largeTitle);
    parts().forEach((part) => observer.observe(part));
    return () => {
      observer.disconnect();
      left.style.minWidth = '';
    };
  }, [largeTitles, viewedSegment?.name, segmentMeta, totalMembers, shouldShowLoading]);

  const headerSearch = shouldShowMemberControls && (
    <>
      <Box className="hidden lg:flex">
        <MembersHeaderSearch search={searchInput} collapsible onSearchChange={handleSearchChange} />
      </Box>
      <PageHeader.Action
        aria-expanded={showMobileSearch}
        className="lg:hidden"
        label={showMobileSearch ? 'Hide member search' : 'Show member search'}
        iconOnly
        onClick={handleMobileSearchToggle}
      >
        <LucideIcon.Search />
      </PageHeader.Action>
    </>
  );

  // The header's Filter button, while the filter bar isn't showing. A segment whose last filter
  // was removed shows the bar, with a Filter button of its own.
  const headerFilters = shouldShowMemberControls &&
    ((!hasFilters && !segmentWithoutFilters) || mobileFilters) && (
      <MembersFilters
        clearAction={clearAction}
        filters={filters}
        mobileBarContainer={mobileFilterBar}
        multipleActiveSubscriptionsCount={multipleActiveSubscriptionsCount}
        segmentActions={segmentActions}
        onFiltersChange={setFilters}
      />
    );

  const mobileSearchRow = shouldShowMemberControls && shouldShowMobileSearchRow && (
    <Box className="w-full lg:hidden">
      <MembersHeaderSearch
        ariaLabel="Search members mobile"
        autoFocus={mobileSearchOpenedByUser}
        search={searchInput}
        onSearchChange={handleSearchChange}
      />
    </Box>
  );

  return (
    <Box className="size-full">
      <Container className="relative flex h-full flex-col" size="page">
        <ListPage
          className={cn(
            largeTitles && '[&_[data-testid=members-list-scroll-root]>div:first-child_th]:h-11',
          )}
          data-testid="members-page"
        >
          {/* Under the Admin 7 design the header is pulled up over the large title, so its
              buttons sit beside it. The title is a button here, so the header lets clicks
              through to it until it has scrolled into the header's place, and keeps its own
              buttons and the rows under it clickable. */}
          <ListPage.Header className="py-4 sidebar:py-5 [&_[data-page-header=actions]]:pointer-events-auto [&_[data-page-header=page-header]~*]:pointer-events-auto [&[data-large-title-header]:not([data-condensed])]:pointer-events-none">
            <div ref={setHeaderContentRef} className="flex flex-col gap-4 sidebar:gap-6">
              <PageHeader blurredBackground={false} sticky={false}>
                {/* The title block takes the room the actions leave, whatever it holds. A
                    segment's facts can be a long line, and are cut short rather than pushing the
                    actions to a row below. And the title has real room to measure itself against,
                    not a block that is only as wide as the title. */}
                <PageHeader.Left className="min-w-48 flex-1 basis-0">
                  {/* The title is a row of its own, as tall as the header's buttons, with the
                      title centred in it. It is then in the same place whether or not a segment's
                      facts follow: they are added under the row and only make the header taller. */}
                  <PageHeader.Title className="flex h-(--control-height) items-center">
                    {/* POC (poc/segments-ui): under a large title (Admin 7), as in Admin7Vision,
                        a small breadcrumb above the segment's large name: Members, then the
                        segment. */}
                    {viewedSegment && largeTitles && (
                      <PageHeader.Breadcrumb className="pt-0 pb-1">
                        <Breadcrumb>
                          <BreadcrumbList>
                            <BreadcrumbItem>
                              <BreadcrumbLink asChild>
                                <Link data-test-link="members-back" to="/members">
                                  Members
                                </Link>
                              </BreadcrumbLink>
                            </BreadcrumbItem>
                            <BreadcrumbSeparator />
                            <BreadcrumbItem>
                              <BreadcrumbPage className="truncate">
                                {viewedSegment.name}
                              </BreadcrumbPage>
                            </BreadcrumbItem>
                          </BreadcrumbList>
                        </Breadcrumb>
                      </PageHeader.Breadcrumb>
                    )}
                    {/* One item of that row, so the title and its count still read as a line
                        of text, on one baseline, as they did before. It takes the row's whole
                        width: the title may shorten to fit its container, and a container only
                        as wide as the title itself made it shorten by a fraction of a pixel
                        whenever the count beside it was hidden, as it is while members load. */}
                    <span className="min-w-0 flex-1">
                      {/* POC (poc/segments-ui): the title is a heading again, not the way
                          between segments. Switching from the title is deferred while the
                          Admin 7 navigation is worked out: segments are opened from the
                          sidebar. The switcher is in this branch's history. */}
                      <span className="truncate" data-testid="members-title">
                        {viewedSegment && largeTitles ? (
                          viewedSegment.name
                        ) : viewedSegment ? (
                          // POC (poc/segments-ui): with a segment open, the title is Shade's
                          // breadcrumb, as a member's page has it: Members, then the segment. It
                          // says the page is a segment's, and Members goes back to every member.
                          <Breadcrumb className="inline-flex">
                            <BreadcrumbList>
                              <BreadcrumbItem>
                                <BreadcrumbLink asChild>
                                  <Link data-test-link="members-back" to="/members">
                                    Members
                                  </Link>
                                </BreadcrumbLink>
                              </BreadcrumbItem>
                              <BreadcrumbSeparator />
                              <BreadcrumbItem>
                                <BreadcrumbPage className="truncate">
                                  {viewedSegment.name}
                                </BreadcrumbPage>
                              </BreadcrumbItem>
                            </BreadcrumbList>
                          </Breadcrumb>
                        ) : (
                          'Members'
                        )}
                      </span>
                      {/* The count sits as far from the title as it does on main. There the
                          small title has a space before the count, and the large one a set gap
                          in its place. */}
                      <span className="[[data-large-title]_&]:hidden"> </span>
                      {!shouldShowLoading && totalMembers > 0 && (
                        <PageHeader.Count className="hidden sm:inline [[data-large-title]_&]:ml-4">
                          {formatNumber(totalMembers)}
                        </PageHeader.Count>
                      )}
                    </span>
                    {viewedSegment && segmentMeta && (
                      <PageHeader.Meta className="truncate [[data-page-header=large-title]_&]:mt-2">
                        {segmentMeta}
                      </PageHeader.Meta>
                    )}
                  </PageHeader.Title>
                </PageHeader.Left>
                <PageHeader.Actions>
                  <PageHeader.ActionGroup className="ml-auto flex-wrap justify-end sm:ml-0 sm:flex-nowrap">
                    {headerSearch}
                    {mobileFilters && headerFilters}
                    <MembersActions
                      canBulkDelete={canBulkDelete}
                      hasFilterOrSearch={hasFilterOrSearch}
                      memberCount={totalMembers}
                      nql={nql}
                      search={search}
                      // POC (poc/segments-ui): a segment's page isn't the members list. Adding
                      // or importing a member doesn't add them to the segment: they join it only
                      // if they happen to match its filters. So neither is offered there, and a
                      // segment with nobody in it has nothing left in the menu.
                      showImport={!viewedSegment}
                      showMenu={shouldShowMemberControls && !(viewedSegment && totalMembers === 0)}
                      showNewMember={shouldShowMemberControls && !viewedSegment}
                      onImportComplete={() => {
                        void refetch();
                      }}
                    >
                      {!mobileFilters && headerFilters}
                      {/* A labelled secondary action, after the filter and before New member,
                          as Shade's page header orders them. */}
                      {viewedSegment && canChangeSegments && shouldShowMemberControls && (
                        <EditSegmentButton
                          segment={viewedSegment}
                          onDeleted={() => navigate('/members')}
                        />
                      )}
                    </MembersActions>
                  </PageHeader.ActionGroup>
                </PageHeader.Actions>
              </PageHeader>

              {mobileSearchRow}
              {shouldShowMemberControls && mobileFilters && hasFilters && (
                <div ref={setMobileFilterBar} />
              )}
              {shouldShowMemberControls && shouldShowFiltersRow && !mobileFilters && (
                <FilterBar className={filtersClassName}>
                  <MembersFilters
                    clearAction={clearAction}
                    filters={filters}
                    multipleActiveSubscriptionsCount={multipleActiveSubscriptionsCount}
                    segmentActions={segmentActions}
                    showActions={segmentWithoutFilters}
                    onFiltersChange={setFilters}
                  />
                </FilterBar>
              )}
              {hasStripeEnabled && (
                <MultipleActiveSubscriptionsBanner
                  count={multipleActiveSubscriptionsCount}
                  hasResolvedCount={hasResolvedMultipleActiveSubscriptionsCount}
                  nql={nql}
                  search={search}
                />
              )}
            </div>
          </ListPage.Header>
          <ListPage.Body>
            {shouldShowLoading ? (
              <div className="flex flex-1 items-center justify-center">
                <LoadingIndicator size="lg" />
              </div>
            ) : isError ? (
              <div className="mb-16 flex flex-1 flex-col items-center justify-center">
                <h2 className="mb-2 text-xl font-medium">Error loading members</h2>
                <p className="mb-4 text-muted-foreground">Please reload the page to try again</p>
                <Button onClick={() => window.location.reload()}>Reload page</Button>
              </div>
            ) : !data?.members.length ? (
              hasFilterOrSearch ? (
                <div className="flex flex-1 flex-col items-center justify-center">
                  <EmptyIndicator
                    actions={
                      <Button variant="outline" onClick={handleShowAllMembers}>
                        Show all members
                      </Button>
                    }
                    title="No matching members found."
                  >
                    <LucideIcon.Users />
                  </EmptyIndicator>
                </div>
              ) : (
                <MembersEmptyState
                  membershipsEnabled={membershipsEnabled}
                  onMemberCreated={async () => {
                    await refetch();
                  }}
                />
              )
            ) : (
              <MembersList
                activeColumns={activeColumns}
                backPath={`${location.pathname}${location.search}`}
                fetchNextPage={() => void fetchNextPage()}
                hasNextPage={hasNextPage}
                isFetchingNextPage={isFetchingNextPage}
                isLoading={isFetching && !isFetchingNextPage}
                items={data.members}
                pageHeaderRef={headerRef}
                showEmailOpenRate={emailAnalyticsEnabled}
                timezone={timezone}
                totalItems={totalMembers}
              />
            )}
            {shouldShowMembersHelpCards && (
              <div className={cn(data?.members.length && 'mt-8')}>
                <MembersHelpCards />
              </div>
            )}
          </ListPage.Body>
        </ListPage>
        <PocControls
          openSegmentId={viewedSegment?.id}
          onSegmentCreated={(segment) => navigate(buildSegmentUrl(segment))}
        />
      </Container>
    </Box>
  );
};

const Members: React.FC = () => {
  const [searchParams] = useSearchParams();
  // A member's page draws a map behind its header; fetching the atlas now means
  // it is usually there before the admin opens one.
  useIdlePreload(preloadMapAtlas, true);
  const { data: settingsData, isLoading: isSettingsLoading } = useBrowseSettings({});
  const { data: configData, isLoading: isConfigLoading } = useBrowseConfig();
  const filterParam = searchParams.get('filter') ?? undefined;
  const hasResolvedSettings = Boolean(settingsData?.settings);

  const { newsletters: gateNewsletters, customFields: gateCustomFields } =
    useMemberFilterSources(filterParam);

  const shouldDelayHydration = shouldDelayMembersFilterHydration(filterParam, {
    hasResolvedSettings,
    isLoadingSettings: isSettingsLoading,
    newsletters: gateNewsletters,
    customFields: gateCustomFields,
  });

  if (
    isSettingsLoading ||
    isConfigLoading ||
    !settingsData?.settings ||
    !configData?.config ||
    shouldDelayHydration
  ) {
    return (
      <Box className="size-full">
        <Container className="relative flex h-full flex-col" size="page">
          <ListPage>
            <ListPage.Header className="py-4 sidebar:py-6">
              <PageHeader blurredBackground={false} sticky={false}>
                <PageHeader.Left>
                  <PageHeader.Title>Members</PageHeader.Title>
                </PageHeader.Left>
              </PageHeader>
            </ListPage.Header>
            <ListPage.Body>
              <div className="flex flex-1 items-center justify-center">
                <LoadingIndicator size="lg" />
              </div>
            </ListPage.Body>
          </ListPage>
        </Container>
      </Box>
    );
  }

  const timezone = getSiteTimezone(settingsData.settings);
  const membersSignupAccess = getSettingValue<string>(
    settingsData.settings,
    'members_signup_access',
  );
  const membershipsEnabled = membersSignupAccess !== 'none';
  const emailAnalyticsEnabled = configData.config.emailAnalytics === true;
  const hasStripeEnabled = checkStripeEnabled(settingsData.settings, configData.config);

  return (
    <MembersPage
      emailAnalyticsEnabled={emailAnalyticsEnabled}
      hasStripeEnabled={hasStripeEnabled}
      membershipsEnabled={membershipsEnabled}
      timezone={timezone}
    />
  );
};

export default Members;
