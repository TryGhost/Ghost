import DateRangeSelect from '@/analytics/views/stats/components/date-range-select';
import DisabledSourcesIndicator from '@/shared/analytics/disabled-sources-indicator';
import GrowthKPIs from './components/growth-kpis';
import GrowthSources from './components/growth-sources';
import { GrowthSortControl } from './components/growth-table';
import {
  GrowthMetricCell,
  compactGrowthRow,
  compactGrowthTable,
} from '@/shared/analytics/growth-table';
import { Inline, Stack } from '@tryghost/shade/primitives';
import { useFeatureFlag } from '@tryghost/admin-x-framework/hooks';
import NewSubscribersCadence from './components/new-subscribers-cadence';
import PaidMembersChangeChart from './components/paid-subscription-change-chart';
import React, { useEffect, useMemo, useState } from 'react';
import SortButton from '@/analytics/views/stats/components/sort-button';
import StatsHeader from '@/analytics/views/stats/layout/stats-header';
import StatsLayout from '@/analytics/views/stats/layout/stats-layout';
import StatsView from '@/analytics/views/stats/layout/stats-view';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyIndicator,
  NavbarActions,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tabs,
  TabsList,
  TabsTrigger,
  RowPrimaryAction,
} from '@tryghost/shade/components';
import {
  CONTENT_TYPES,
  type ContentType,
  getContentTitle,
  getGrowthContentDescription,
} from '@/analytics/utils/content-helpers';
import { LucideIcon, cn, formatDisplayDate, formatNumber } from '@tryghost/shade/utils';
import { getClickHandler } from '@/analytics/utils/url-helpers';
import { centsToDollars, getPeriodText } from '@/shared/analytics/chart-helpers';
import { getSiteTimezone } from '@tryghost/admin-x-framework/utils/get-site-timezone';
import {
  useMembersTrackSources,
  usePaidMembersEnabled,
} from '@tryghost/admin-x-framework/api/settings';
import { useAnalytics } from '@/analytics/providers/analytics-context';
import { useAnalyticsData } from '@/shared/analytics/use-analytics-data';
import { useGrowthStats } from '@/analytics/hooks/use-growth-stats';
import { useNavigate, useSearchParams } from '@tryghost/admin-x-framework';
import { useTopPostsStatsWithRange } from '@/analytics/hooks/use-top-posts-stats-with-range';
import type { TopPostStatItem } from '@tryghost/admin-x-framework/api/stats';

// Type for unified content data that combines top content with growth metrics
interface UnifiedGrowthContentData {
  pathname?: string;
  attribution_url: string;
  attribution_type: string | null;
  attribution_id: string | null;
  title: string;
  post_id: string | null;
  post_uuid?: string;
  free_members: number;
  paid_members: number;
  mrr: number;
  percentage?: number;
  published_at: string | null;
  url_exists: boolean;
}

type TopPostsOrder = 'free_members desc' | 'paid_members desc' | 'mrr desc';
type SourcesOrder = 'free_members desc' | 'paid_members desc' | 'mrr desc' | 'source desc';
type UnifiedSortOrder = TopPostsOrder | SourcesOrder;

const Growth: React.FC = () => {
  const { range } = useAnalytics();
  const mobile = useFeatureFlag('admin7Mobile');
  const { site, settings } = useAnalyticsData();

  const siteTimezone = getSiteTimezone(settings);
  const navigate = useNavigate();
  const [sortBy, setSortBy] = useState<UnifiedSortOrder>('free_members desc');
  const [selectedContentType, setSelectedContentType] = useState<ContentType>(
    CONTENT_TYPES.POSTS_AND_PAGES,
  );
  const [searchParams] = useSearchParams();
  const paidMembersEnabled = usePaidMembersEnabled();
  const membersTrackSources = useMembersTrackSources();

  // Get the initial tab from URL search parameters
  const initialTab = searchParams.get('tab') || 'total-members';

  // Track current KPI tab to conditionally show paid member charts
  const [currentKpiTab, setCurrentKpiTab] = useState(initialTab);

  // Sync currentKpiTab with URL changes (one-way: URL -> state only)
  useEffect(() => {
    if (initialTab !== currentKpiTab) {
      setCurrentKpiTab(initialTab);
    }
  }, [initialTab]);

  // Get stats from custom hook once
  const {
    isLoading,
    chartData,
    dateFrom,
    memberChangeData,
    totals,
    currencySymbol,
    subscriptionData,
  } = useGrowthStats(range);

  // Get growth data with post_type filtering - only call when not on Sources tab
  const { data: topPostsData, isLoading: isTopPostsLoading } = useTopPostsStatsWithRange(
    range,
    sortBy as TopPostsOrder,
    selectedContentType as 'posts' | 'pages' | 'posts_and_pages',
  );

  // Sources data is now handled by the GrowthSources component

  // Transform and deduplicate data for display
  const transformedTopPosts = useMemo<UnifiedGrowthContentData[]>(() => {
    const growthData = topPostsData?.stats || [];

    // First deduplicate by post_id/title to handle backend duplicates
    const uniqueData = growthData.reduce(
      (acc: Map<string, TopPostStatItem>, item: TopPostStatItem) => {
        const key =
          item.post_id ||
          (item.title && item.title.trim() !== '' ? item.title : item.attribution_url);
        if (!key) {
          // Skip items that have no valid key - this should not happen with proper backend data
          return acc;
        }
        if (!acc.has(key)) {
          acc.set(key, item);
        } else {
          // If duplicate, sum the metrics
          const existing = acc.get(key)!;
          existing.free_members += item.free_members;
          existing.paid_members += item.paid_members;
          existing.mrr += item.mrr;
          acc.set(key, existing);
        }
        return acc;
      },
      new Map<string, TopPostStatItem>(),
    );

    const filteredData = Array.from(uniqueData.values());

    // Calculate total metrics for the filtered dataset for percentage calculation
    const totalFreeMembers = filteredData.reduce(
      (sum: number, item: TopPostStatItem) => sum + item.free_members,
      0,
    );
    const totalPaidMembers = filteredData.reduce(
      (sum: number, item: TopPostStatItem) => sum + item.paid_members,
      0,
    );
    const totalMrr = filteredData.reduce((sum: number, item: TopPostStatItem) => sum + item.mrr, 0);

    // Add percentage based on current sort
    return filteredData.map((item: TopPostStatItem) => {
      let percentage = 0;
      if (sortBy.includes('free_members') && totalFreeMembers > 0) {
        percentage = item.free_members / totalFreeMembers;
      } else if (sortBy.includes('paid_members') && totalPaidMembers > 0) {
        percentage = item.paid_members / totalPaidMembers;
      } else if (sortBy.includes('mrr') && totalMrr > 0) {
        percentage = item.mrr / totalMrr;
      }

      return {
        title: item.title || item.attribution_url,
        post_id: item.post_id,
        attribution_url: item.attribution_url,
        attribution_type: item.attribution_type,
        attribution_id: item.attribution_id,
        free_members: item.free_members,
        paid_members: item.paid_members,
        mrr: item.mrr,
        percentage,
        published_at: item.published_at,
        url_exists: item.url_exists ?? true,
      };
    });
  }, [topPostsData, sortBy]);

  const isPageLoading = isLoading;
  const isTableLoading = isLoading || isTopPostsLoading;

  const contentTabs = (
    <Tabs
      value={selectedContentType}
      variant="button-sm"
      onValueChange={(value: string) => {
        setSelectedContentType(value as ContentType);
      }}
    >
      <TabsList>
        <TabsTrigger value={CONTENT_TYPES.POSTS_AND_PAGES}>Posts & pages</TabsTrigger>
        <TabsTrigger value={CONTENT_TYPES.POSTS}>Posts</TabsTrigger>
        <TabsTrigger value={CONTENT_TYPES.PAGES}>Pages</TabsTrigger>
        <TabsTrigger value={CONTENT_TYPES.SOURCES}>Sources</TabsTrigger>
      </TabsList>
    </Tabs>
  );

  return (
    <StatsLayout>
      <StatsHeader>
        <NavbarActions>
          <DateRangeSelect />
        </NavbarActions>
      </StatsHeader>
      <StatsView
        data={isPageLoading ? undefined : chartData}
        isLoading={false}
        loadingComponent={<></>}
      >
        <Card data-testid="total-members-card">
          <CardContent className="analytics-phone:px-4 analytics-phone:pb-4">
            <GrowthKPIs
              chartData={chartData}
              currencySymbol={currencySymbol}
              initialTab={initialTab}
              isLoading={isPageLoading}
              totals={totals}
              onTabChange={setCurrentKpiTab}
            />
          </CardContent>
        </Card>
        {paidMembersEnabled && currentKpiTab === 'paid-members' && (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2 xl:grid-cols-[2fr_minmax(460px,1fr)] analytics-phone:gap-4">
            <PaidMembersChangeChart
              dateFrom={dateFrom}
              isLoading={isPageLoading}
              memberData={memberChangeData}
              range={range}
              subscriptionData={subscriptionData}
            />
            <NewSubscribersCadence isLoading={isPageLoading} range={range} />
          </div>
        )}
        <Card
          className={cn(
            'w-full overflow-x-auto',
            mobile && '@container/growth max-lg:overflow-x-visible',
          )}
          data-testid="top-content-card"
        >
          <CardHeader className={mobile ? 'max-lg:@max-[400px]/growth:p-4' : undefined}>
            {mobile ? (
              <Inline align="start" gap="sm" justify="between">
                <Stack className="min-w-0 space-y-1.5" gap="none">
                  <CardTitle>{getContentTitle(selectedContentType)}</CardTitle>
                  <CardDescription className="max-lg:@max-[800px]/growth:text-pretty">
                    {getGrowthContentDescription(selectedContentType, range, getPeriodText)}
                  </CardDescription>
                </Stack>
                <GrowthSortControl
                  paidMembersEnabled={paidMembersEnabled}
                  setSortBy={setSortBy}
                  sortBy={sortBy}
                />
              </Inline>
            ) : (
              <>
                <CardTitle>{getContentTitle(selectedContentType)}</CardTitle>
                <CardDescription>
                  {getGrowthContentDescription(selectedContentType, range, getPeriodText)}
                </CardDescription>
              </>
            )}
          </CardHeader>
          <CardContent
            className={
              mobile ? 'max-lg:@max-[400px]/growth:px-4 max-lg:@max-[400px]/growth:pb-4' : undefined
            }
          >
            {mobile && (
              <div className="mb-4 overflow-x-auto lg:hidden @[800px]/growth:hidden">
                {contentTabs}
              </div>
            )}
            <Table className={mobile ? compactGrowthTable : undefined}>
              <TableHeader className={mobile ? 'max-lg:@max-[800px]/growth:hidden' : undefined}>
                <TableRow className="[&>th]:h-auto [&>th]:pt-0 [&>th]:pb-2">
                  <TableHead className="min-w-[320px] pl-0">{contentTabs}</TableHead>
                  <TableHead className="w-[140px] text-right">
                    {paidMembersEnabled ? (
                      <SortButton
                        activeSortBy={sortBy}
                        setSortBy={setSortBy}
                        sortBy="free_members desc"
                      >
                        Free members
                      </SortButton>
                    ) : (
                      <>Free members</>
                    )}
                  </TableHead>
                  {paidMembersEnabled && (
                    <>
                      <TableHead className="w-[140px] text-right">
                        <SortButton
                          activeSortBy={sortBy}
                          setSortBy={setSortBy}
                          sortBy="paid_members desc"
                        >
                          Paid members
                        </SortButton>
                      </TableHead>
                      <TableHead className="w-[140px] text-right">
                        <SortButton activeSortBy={sortBy} setSortBy={setSortBy} sortBy="mrr desc">
                          MRR impact
                        </SortButton>
                      </TableHead>
                    </>
                  )}
                </TableRow>
              </TableHeader>
              {selectedContentType === CONTENT_TYPES.SOURCES ? (
                <GrowthSources
                  limit={20}
                  range={range}
                  setSortBy={(newSortBy: SourcesOrder) => setSortBy(newSortBy)}
                  showViewAll={true}
                  sortBy={sortBy}
                />
              ) : (
                <TableBody>
                  {isTableLoading ? (
                    <TableRow className="last:border-none">
                      <TableCell className="border-none py-2" colSpan={1}>
                        <Skeleton
                          containerClassName="space-y-2"
                          count={5}
                          maxWidth={75}
                          randomize
                        />
                      </TableCell>
                    </TableRow>
                  ) : !membersTrackSources ? (
                    <TableRow className="last:border-none">
                      <TableCell
                        className="border-none py-12 group-hover:bg-transparent!"
                        colSpan={paidMembersEnabled ? 4 : 2}
                      >
                        <DisabledSourcesIndicator />
                      </TableCell>
                    </TableRow>
                  ) : transformedTopPosts.length > 0 ? (
                    transformedTopPosts.map((post, index) => (
                      <TableRow
                        key={`${selectedContentType}-${post.post_id || `${post.title}-${index}`}`}
                        className={cn('last:border-none', mobile && compactGrowthRow)}
                      >
                        <TableCell
                          className={
                            mobile
                              ? 'max-lg:@max-[800px]/growth:col-span-full max-lg:@max-[800px]/growth:min-w-0 max-lg:@max-[800px]/growth:p-0 max-lg:@max-[800px]/growth:whitespace-normal'
                              : undefined
                          }
                        >
                          <div
                            className={cn(
                              'group/link inline-flex flex-col items-start gap-px',
                              mobile &&
                                'max-lg:@max-[800px]/growth:grid max-lg:@max-[800px]/growth:w-full max-lg:@max-[800px]/growth:min-w-0 max-lg:@max-[800px]/growth:grid-cols-[minmax(0,1fr)_auto] max-lg:@max-[800px]/growth:gap-x-3',
                            )}
                          >
                            {post.post_id && post.attribution_type === 'post' ? (
                              <RowPrimaryAction asChild>
                                <Button
                                  className={cn(
                                    'h-auto p-0 text-left leading-tight font-medium whitespace-normal hover:underline!',
                                    mobile &&
                                      'max-lg:@max-[800px]/growth:block max-lg:@max-[800px]/growth:min-w-0 max-lg:@max-[800px]/growth:leading-normal max-lg:@max-[800px]/growth:font-semibold max-lg:@max-[800px]/growth:wrap-anywhere max-lg:@max-[800px]/growth:hover:no-underline!',
                                  )}
                                  title="View post analytics"
                                  variant="link"
                                  onClick={getClickHandler(
                                    post.attribution_url,
                                    post.post_id,
                                    site.url || '',
                                    navigate,
                                    post.attribution_type,
                                  )}
                                >
                                  <span
                                    className={
                                      mobile ? 'max-lg:@max-[800px]/growth:line-clamp-2' : undefined
                                    }
                                  >
                                    {post.title}
                                  </span>
                                </Button>
                              </RowPrimaryAction>
                            ) : (
                              <span
                                className={cn(
                                  'font-medium',
                                  mobile &&
                                    'max-lg:@max-[800px]/growth:line-clamp-2 max-lg:@max-[800px]/growth:min-w-0 max-lg:@max-[800px]/growth:font-semibold max-lg:@max-[800px]/growth:wrap-anywhere',
                                )}
                              >
                                {post.title}
                              </span>
                            )}
                            {post.published_at &&
                              formatDisplayDate &&
                              new Date(post.published_at).getTime() > 0 && (
                                <span
                                  className={cn(
                                    'text-muted-foreground',
                                    mobile &&
                                      'max-lg:@max-[800px]/growth:text-right max-lg:@max-[800px]/growth:text-sm max-lg:@max-[800px]/growth:font-normal max-lg:@max-[800px]/growth:whitespace-nowrap',
                                  )}
                                >
                                  <span
                                    className={
                                      mobile ? 'max-lg:@max-[800px]/growth:hidden' : undefined
                                    }
                                  >
                                    Published on{' '}
                                  </span>
                                  {formatDisplayDate(post.published_at, siteTimezone)}
                                </span>
                              )}
                          </div>
                        </TableCell>
                        <GrowthMetricCell label="Free members">
                          {post.free_members > 0 && '+'}
                          {formatNumber(post.free_members)}
                        </GrowthMetricCell>
                        {paidMembersEnabled && (
                          <>
                            <GrowthMetricCell label="Paid members">
                              {post.paid_members > 0 && '+'}
                              {formatNumber(post.paid_members)}
                            </GrowthMetricCell>
                            <GrowthMetricCell label="MRR impact">
                              {post.mrr > 0 && '+'}
                              {currencySymbol}
                              {formatNumber(centsToDollars(post.mrr))}
                            </GrowthMetricCell>
                          </>
                        )}
                      </TableRow>
                    ))
                  ) : (
                    <TableRow className="border-none">
                      <TableCell
                        className="py-12 group-hover:bg-transparent!"
                        colSpan={paidMembersEnabled ? 4 : 2}
                      >
                        <EmptyIndicator
                          description="Try adjusting your date range to see more data."
                          title={`No conversions ${getPeriodText(range)}`}
                        >
                          <LucideIcon.ChartColumnIncreasing strokeWidth={1.5} />
                        </EmptyIndicator>
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              )}
            </Table>
          </CardContent>
        </Card>
      </StatsView>
    </StatsLayout>
  );
};

export default Growth;
