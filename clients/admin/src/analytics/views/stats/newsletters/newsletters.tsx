import NewsletterKPIs from './components/newsletters-kpis';
import React, { useMemo, useState } from 'react';
import SortButton from '@/analytics/views/stats/components/sort-button';
import SortMenu from '@/analytics/views/stats/components/sort-menu';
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
  SkeletonTable,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  RowPrimaryAction,
} from '@tryghost/shade/components';
import {
  LucideIcon,
  cn,
  formatDisplayDate,
  formatNumber,
  formatPercentage,
} from '@tryghost/shade/utils';
import { Inline } from '@tryghost/shade/primitives';
import { useFeatureFlag } from '@tryghost/admin-x-framework/hooks';
import { Navigate, useNavigate, useSearchParams } from '@tryghost/admin-x-framework';
import {
  useEmailTrackClicks,
  useEmailTrackOpens,
  useNewslettersEnabled,
} from '@tryghost/admin-x-framework/api/settings';
import { getPeriodText, getRangeDates } from '@/shared/analytics/chart-helpers';
import { getSiteTimezone } from '@tryghost/admin-x-framework/utils/get-site-timezone';
import { useBrowseNewsletters } from '@tryghost/admin-x-framework/api/newsletters';
import { useAnalytics } from '@/analytics/providers/analytics-context';
import { useAnalyticsData } from '@/shared/analytics/use-analytics-data';
import {
  UnsupportedNewsletterPaginationError,
  useNewsletterPeriodStats,
} from '@/analytics/hooks/use-newsletter-period-stats';
import {
  useNewsletterStatsWithRangeSplit,
  useSubscriberCountWithRange,
} from '@/analytics/hooks/use-newsletter-stats-with-range';
import type { TopNewslettersOrder } from '@/analytics/hooks/use-newsletter-stats-with-range';

export type AvgsDataItem = {
  post_id: string;
  post_title: string;
  send_date: Date | string;
  sent_to: number;
  total_opens: number;
  open_rate: number;
  total_clicks?: number;
  click_rate?: number;
};

type NewsletterMetricProps = {
  label: string;
  count: number;
  rate?: number;
  loading?: boolean;
  responsive: boolean;
  admin7Design: boolean;
};

function NewsletterMetric({
  label,
  count,
  rate,
  loading,
  responsive,
  admin7Design,
}: NewsletterMetricProps) {
  return (
    <TableCell
      className={cn(
        'text-right',
        admin7Design ? 'tabular-nums' : 'font-mono text-sm',
        responsive && '@max-[680px]/newsletters:text-left',
        admin7Design
          ? '@max-[680px]/newsletters:mt-2'
          : responsive && '@max-[680px]/newsletters:mt-3',
      )}
    >
      {responsive && (
        <span
          className={cn(
            'mb-0.5 block font-sans text-muted-foreground @[680px]/newsletters:hidden',
            admin7Design && 'text-sm',
          )}
        >
          {label}
        </span>
      )}
      {loading ? (
        <span className="inline-block h-4 w-8 animate-pulse rounded bg-muted" />
      ) : rate === undefined ? (
        formatNumber(count)
      ) : (
        <>
          <span
            className={cn(
              responsive ? '@[680px]/newsletters:group-hover:hidden' : 'group-hover:hidden',
              admin7Design && '@[680px]/newsletters:group-focus-within:hidden',
            )}
          >
            {formatPercentage(rate)}
          </span>
          <span
            className={cn(
              responsive
                ? 'hidden @[680px]/newsletters:group-hover:block!'
                : 'hidden group-hover:visible! group-hover:block!',
              admin7Design && '@[680px]/newsletters:group-focus-within:block!',
            )}
          >
            {formatNumber(count)}
          </span>
        </>
      )}
    </TableCell>
  );
}

// Separate component for just the table rows that handles data fetching
const NewsletterTableRows: React.FC<{
  range: number;
  selectedNewsletterId: string | null | undefined;
  shouldFetchStats: boolean;
  sortBy: TopNewslettersOrder;
}> = React.memo(({ range, selectedNewsletterId, shouldFetchStats, sortBy }) => {
  const navigate = useNavigate();
  const admin7Design = useFeatureFlag('admin7Design');
  const mobile = useFeatureFlag('admin7Mobile');
  const responsive = admin7Design || mobile;
  const { settings } = useAnalyticsData();

  const siteTimezone = getSiteTimezone(settings);

  // Fetch newsletter stats with reactive sort order - isolated to this component
  const {
    data: newsletterStatsData,
    isLoading: isStatsLoading,
    isClicksLoading,
  } = useNewsletterStatsWithRangeSplit(
    range,
    sortBy, // Reactive to sort changes, but only affects this component
    selectedNewsletterId ? selectedNewsletterId : undefined,
    Boolean(shouldFetchStats),
  );

  const emailTrackClicksEnabled = useEmailTrackClicks();
  const emailTrackOpensEnabled = useEmailTrackOpens();

  // Data is already sorted by the API based on sortBy
  const sortedStats = useMemo(() => newsletterStatsData?.stats || [], [newsletterStatsData]);

  const colSpan =
    emailTrackOpensEnabled && emailTrackClicksEnabled
      ? 5
      : emailTrackOpensEnabled
        ? 4
        : emailTrackClicksEnabled
          ? 4
          : 3;

  // Memoize loading rows to prevent recreation on every render
  const loadingRows = useMemo(
    () => (
      <>
        <TableRow className="last:border-none [&>td]:py-2.5">
          <TableCell className="font-medium" colSpan={colSpan}>
            <SkeletonTable className="mt-5" />
          </TableCell>
        </TableRow>
      </>
    ),
    [colSpan],
  );

  // Memoize the data rows based on the actual data and loading states
  const dataRows = useMemo(() => {
    return sortedStats.length > 0 ? (
      <>
        {sortedStats.map((post) => (
          <TableRow
            key={post.post_id}
            className={cn(
              admin7Design ? '@[680px]/newsletters:h-11' : 'last:border-none [&>td]:py-2.5',
              responsive &&
                '@max-[680px]/newsletters:grid @max-[680px]/newsletters:grid-cols-3 @max-[680px]/newsletters:gap-x-4 @max-[680px]/newsletters:shade-row-stacked @max-[680px]/newsletters:[&>td]:p-0',
              admin7Design && '@max-[680px]/newsletters:py-3',
              responsive &&
                !admin7Design &&
                '@max-[680px]/newsletters:py-4 @max-[680px]/newsletters:first:pt-2 @max-[680px]/newsletters:last:pb-0 @max-[680px]/newsletters:hover:bg-transparent',
            )}
          >
            <TableCell
              className={cn(
                'font-medium',
                admin7Design && 'static text-md tracking-[-0.015em]',
                responsive &&
                  'min-w-0 pl-0 @max-[680px]/newsletters:col-span-full @max-[680px]/newsletters:grid @max-[680px]/newsletters:grid-cols-[minmax(0,1fr)_auto] @max-[680px]/newsletters:items-start @max-[680px]/newsletters:gap-x-3',
              )}
            >
              <div
                className={cn(
                  'group/link inline-flex items-center gap-2',
                  responsive && 'w-full min-w-0',
                )}
              >
                {post.post_id ? (
                  <RowPrimaryAction asChild>
                    <Button
                      className={cn(
                        'h-auto p-0 text-left whitespace-normal',
                        admin7Design
                          ? 'block min-w-0 text-md font-medium tracking-[-0.015em] wrap-anywhere hover:no-underline!'
                          : 'hover:underline!',
                        responsive &&
                          !admin7Design &&
                          'block min-w-0 font-semibold wrap-anywhere @max-[680px]/newsletters:hover:no-underline!',
                      )}
                      title={admin7Design ? undefined : 'View post analytics'}
                      variant="link"
                      onClick={() => {
                        navigate(`/posts/analytics/${post.post_id}/`);
                      }}
                    >
                      {responsive ? (
                        <span className="line-clamp-2">{post.post_title}</span>
                      ) : (
                        post.post_title
                      )}
                    </Button>
                  </RowPrimaryAction>
                ) : (
                  <>{post.post_title}</>
                )}
              </div>
              {responsive && (
                <span className="text-right text-sm font-normal whitespace-nowrap text-muted-foreground @[680px]/newsletters:hidden">
                  {formatDisplayDate(post.send_date, siteTimezone)}
                </span>
              )}
            </TableCell>
            <TableCell
              className={cn(
                'whitespace-nowrap',
                admin7Design ? 'text-muted-foreground tabular-nums' : 'text-sm',
                responsive && 'hidden @[680px]/newsletters:table-cell',
              )}
            >
              {formatDisplayDate(post.send_date, siteTimezone)}
            </TableCell>
            <NewsletterMetric
              admin7Design={admin7Design}
              count={post.sent_to}
              label="Sent"
              responsive={responsive}
            />
            {emailTrackOpensEnabled && (
              <NewsletterMetric
                admin7Design={admin7Design}
                count={post.total_opens}
                label="Opens"
                rate={post.open_rate}
                responsive={responsive}
              />
            )}
            {emailTrackClicksEnabled && (
              <NewsletterMetric
                admin7Design={admin7Design}
                count={post.total_clicks}
                label="Clicks"
                loading={isClicksLoading}
                rate={post.click_rate}
                responsive={responsive}
              />
            )}
          </TableRow>
        ))}
      </>
    ) : (
      <TableRow className="border-none hover:bg-transparent" data-table-empty>
        <TableCell className="text-center group-hover:bg-transparent!" colSpan={colSpan}>
          <EmptyIndicator
            className="size-full py-20 analytics-phone:py-12"
            title={`No newsletters ${getPeriodText(range)}`}
          >
            <LucideIcon.Mail strokeWidth={1.5} />
          </EmptyIndicator>
        </TableCell>
      </TableRow>
    );
  }, [
    sortedStats,
    admin7Design,
    responsive,
    isClicksLoading,
    navigate,
    emailTrackClicksEnabled,
    emailTrackOpensEnabled,
    range,
    siteTimezone,
  ]);

  // Show loading rows while data is loading
  if (isStatsLoading || !newsletterStatsData) {
    return loadingRows;
  }

  return dataRows;
});

NewsletterTableRows.displayName = 'NewsletterTableRows';

// Memoized table header component to prevent re-renders
const NewsletterTableHeader: React.FC<{
  sortBy: TopNewslettersOrder;
  setSortBy: (sort: TopNewslettersOrder) => void;
  range: number;
}> = React.memo(({ sortBy, setSortBy, range }) => {
  const admin7Design = useFeatureFlag('admin7Design');
  const mobile = useFeatureFlag('admin7Mobile');
  const responsive = admin7Design || mobile;
  // Memoize the card header content since it only depends on range
  const cardHeaderContent = useMemo(
    () => (
      <CardHeader>
        <CardTitle>Top newsletters</CardTitle>
        <CardDescription> Your best performing newsletters {getPeriodText(range)}</CardDescription>
      </CardHeader>
    ),
    [range],
  );
  const emailTrackClicksEnabled = useEmailTrackClicks();
  const emailTrackOpensEnabled = useEmailTrackOpens();

  const metricWidth = admin7Design ? 'w-[clamp(100px,10vw,148px)]' : undefined;
  return (
    <TableHeader
      className={cn(
        responsive && '@max-[680px]/newsletters:hidden',
        admin7Design && 'group-has-[[data-table-empty]]/ranking:hidden',
      )}
    >
      <TableRow className={admin7Design ? '[&>th]:h-9' : undefined}>
        <TableHead
          className={responsive ? 'pl-0' : 'min-w-[320px]'}
          variant={responsive ? 'default' : 'cardhead'}
        >
          {responsive ? 'Newsletter' : cardHeaderContent}
        </TableHead>
        <TableHead
          aria-sort={sortBy === 'date desc' ? 'descending' : undefined}
          className={cn('w-[65px]', responsive && 'w-[100px]', metricWidth)}
        >
          <SortButton activeSortBy={sortBy} setSortBy={setSortBy} sortBy="date desc">
            Date
          </SortButton>
        </TableHead>
        <TableHead
          aria-sort={sortBy === 'sent_to desc' ? 'descending' : undefined}
          className={cn('w-[90px] text-right', responsive && 'w-[65px]', metricWidth)}
        >
          <SortButton activeSortBy={sortBy} setSortBy={setSortBy} sortBy="sent_to desc">
            Sent
          </SortButton>
        </TableHead>
        {emailTrackOpensEnabled && (
          <TableHead
            aria-sort={sortBy === 'open_rate desc' ? 'descending' : undefined}
            className={cn('w-[90px] text-right', responsive && 'w-[72px]', metricWidth)}
          >
            <SortButton activeSortBy={sortBy} setSortBy={setSortBy} sortBy="open_rate desc">
              Opens
            </SortButton>
          </TableHead>
        )}
        {emailTrackClicksEnabled && (
          <TableHead
            aria-sort={sortBy === 'click_rate desc' ? 'descending' : undefined}
            className={cn('w-[90px] text-right', responsive && 'w-[72px]', metricWidth)}
          >
            <SortButton activeSortBy={sortBy} setSortBy={setSortBy} sortBy="click_rate desc">
              Clicks
            </SortButton>
          </TableHead>
        )}
      </TableRow>
    </TableHeader>
  );
});

NewsletterTableHeader.displayName = 'NewsletterTableHeader';

// Optimized table component that only re-renders rows when data changes
const TopNewslettersTable: React.FC<{
  range: number;
  selectedNewsletterId: string | null | undefined;
  shouldFetchStats: boolean;
}> = React.memo(({ range, selectedNewsletterId, shouldFetchStats }) => {
  const [requestedSort, setSortBy] = useState<TopNewslettersOrder>('open_rate desc');
  const admin7Design = useFeatureFlag('admin7Design');
  const mobile = useFeatureFlag('admin7Mobile');
  const responsive = admin7Design || mobile;
  const opensEnabled = useEmailTrackOpens();
  const clicksEnabled = useEmailTrackClicks();
  const sortOptions: { value: TopNewslettersOrder; label: string }[] = [
    { value: 'date desc', label: 'Newest first' },
    { value: 'sent_to desc', label: 'Most sent' },
    ...(opensEnabled ? [{ value: 'open_rate desc' as const, label: 'Highest open rate' }] : []),
    ...(clicksEnabled ? [{ value: 'click_rate desc' as const, label: 'Highest click rate' }] : []),
  ];
  const sortBy =
    admin7Design && !sortOptions.some(({ value }) => value === requestedSort)
      ? 'date desc'
      : requestedSort;

  return (
    <Card
      className={cn(
        'w-full max-w-full overflow-x-auto',
        responsive && '@container/newsletters overflow-x-visible',
        admin7Design && 'group/ranking bg-transparent',
      )}
      data-testid="top-newsletters-card"
      variant={admin7Design ? 'plain' : 'outline'}
    >
      {responsive && (
        <CardHeader className={admin7Design ? 'pt-0 pb-3' : '@max-[400px]/newsletters:p-4'}>
          <Inline align={admin7Design ? 'center' : 'start'} gap="sm" justify="between">
            {admin7Design ? (
              <h2 className="section-heading [--text-section-heading:var(--text-section-heading-lg)]">
                Top newsletters
              </h2>
            ) : (
              <div className="min-w-0 space-y-1.5">
                <CardTitle>Top newsletters</CardTitle>
                <CardDescription>
                  Your best performing newsletters {getPeriodText(range)}
                </CardDescription>
              </div>
            )}
            <SortMenu
              options={sortOptions}
              selectTriggerClassName="@max-[400px]/newsletters:hidden @[680px]/newsletters:hidden"
              sheetTriggerClassName="@[400px]/newsletters:hidden"
              title="Sort newsletters"
              value={sortBy}
              onValueChange={setSortBy}
            />
          </Inline>
        </CardHeader>
      )}
      <CardContent
        className={
          admin7Design
            ? 'border-0'
            : responsive
              ? '@max-[400px]/newsletters:px-4 @max-[400px]/newsletters:pb-4'
              : undefined
        }
      >
        <Table className={responsive ? 'table-fixed @max-[680px]/newsletters:block' : undefined}>
          <NewsletterTableHeader range={range} setSortBy={setSortBy} sortBy={sortBy} />
          <TableBody
            className={
              responsive
                ? '@max-[680px]/newsletters:block @max-[680px]/newsletters:[&_[colspan]]:block @max-[680px]/newsletters:[&>tr:has(>[colspan])]:block'
                : undefined
            }
          >
            <NewsletterTableRows
              range={range}
              selectedNewsletterId={selectedNewsletterId}
              shouldFetchStats={shouldFetchStats}
              sortBy={sortBy}
            />
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
});

TopNewslettersTable.displayName = 'TopNewslettersTable';

const Newsletters: React.FC = () => {
  const admin7Design = useFeatureFlag('admin7Design');
  const { range, selectedNewsletterId } = useAnalytics();
  const [searchParams] = useSearchParams();
  const newslettersEnabled = useNewslettersEnabled();
  const emailTrackClicksEnabled = useEmailTrackClicks();

  // Get the initial tab from URL search parameters
  const initialTab = searchParams.get('tab') || 'total-subscribers';

  // Get newsletters list for dropdown (without expensive counts)
  const { data: newslettersData, isLoading: isNewslettersLoading } = useBrowseNewsletters({
    searchParams: {
      limit: '50',
    },
  });

  // Only enable stats queries once newsletters are loaded AND we have a newsletter selected
  // This prevents both:
  // 1. Empty API calls before newsletters load
  // 2. Unnecessary calls when no newsletter is selected yet
  const shouldFetchStats =
    !isNewslettersLoading &&
    newslettersData &&
    newslettersData.newsletters.length > 0 &&
    !!selectedNewsletterId;

  // Get subscriber count over time for the selected newsletter
  const { data: subscriberStatsData, isLoading: isSubscriberStatsLoading } =
    useSubscriberCountWithRange(
      range,
      selectedNewsletterId || undefined,
      shouldFetchStats || false,
    );

  // Fetch every send in the selected period for the averages and charts.
  const {
    data: newsletterStatsData,
    isLoading: isNewsletterStatsLoading,
    isError: isNewsletterStatsError,
    error: newsletterStatsError,
    refetch: refetchNewsletterStats,
    isClicksLoading,
    isClicksError,
    refetchClicks,
  } = useNewsletterPeriodStats(
    range,
    selectedNewsletterId || undefined,
    shouldFetchStats || false,
    emailTrackClicksEnabled === true,
  );

  // Find the selected newsletter to get its active_members count
  const selectedNewsletter = useMemo(() => {
    if (!newslettersData?.newsletters || !selectedNewsletterId) {
      return null;
    }
    return newslettersData.newsletters.find((n) => n.id === selectedNewsletterId) || null;
  }, [newslettersData, selectedNewsletterId]);

  // Calculate totals for KPIs - now including proper averages from newsletter stats
  const totals = useMemo(() => {
    // Get total subscribers from the selected newsletter or all newsletters
    const totalSubscribers =
      selectedNewsletter?.count?.active_members || subscriberStatsData?.stats?.[0]?.total || 0;

    // Calculate averages from newsletter stats data
    let avgOpenRate = 0;
    let avgClickRate = 0;

    if (newsletterStatsData?.stats && newsletterStatsData.stats.length > 0) {
      const stats = newsletterStatsData.stats;
      const totalOpenRate = stats.reduce((sum, stat) => sum + (stat.open_rate || 0), 0);
      const totalClickRate = stats.reduce((sum, stat) => sum + (stat.click_rate || 0), 0);

      avgOpenRate = totalOpenRate / stats.length;
      avgClickRate = totalClickRate / stats.length;
    }

    return {
      totalSubscribers,
      avgOpenRate,
      avgClickRate,
    };
  }, [selectedNewsletter, subscriberStatsData, newsletterStatsData]);

  // Create subscribers data from newsletter subscriber stats
  const subscribersData = useMemo(() => {
    if (
      !subscriberStatsData?.stats?.[0]?.values ||
      subscriberStatsData.stats[0].values.length === 0
    ) {
      // When there's no data, create zero points for each day spanning the range
      const { startDate, endDate } = getRangeDates(range);

      const dailyData = [];
      const currentDate = startDate.clone().toDate();
      const endDateObj = endDate.toDate();

      while (currentDate <= endDateObj) {
        dailyData.push({
          date: currentDate.toISOString().split('T')[0],
          value: 0,
        });
        currentDate.setDate(currentDate.getDate() + 1);
      }

      return dailyData;
    }

    const values = subscriberStatsData.stats[0].values;

    // If we only have one data point, create two points spanning the range
    if (values.length === 1) {
      const singlePoint = values[0];
      const now = new Date();
      const rangeInDays = range;
      const startDate = new Date(now.getTime() - rangeInDays * 24 * 60 * 60 * 1000);

      return [
        {
          ...singlePoint,
          date: startDate.toISOString().split('T')[0], // Start of range
        },
        {
          ...singlePoint,
          date: now.toISOString().split('T')[0], // End of range (today)
        },
      ];
    }

    // Convert to the required format - already in the correct format
    return values;
  }, [subscriberStatsData, range]);

  // Create avgsData from newsletter stats for the bar charts, oldest send first
  const avgsData: AvgsDataItem[] = useMemo(
    () => newsletterStatsData?.stats.slice().reverse() ?? [],
    [newsletterStatsData],
  );

  // Separate loading states for different sections
  const isKPIsLoading = isSubscriberStatsLoading;

  // Show data only if there are actual newsletters sent in the time period
  // const hasNewslettersInPeriod = newsletterStatsData?.stats && newsletterStatsData.stats.length > 0;
  // const pageData = isKPIsLoading || isNewsletterStatsLoading ? undefined : (hasNewslettersInPeriod ? ['data exists'] : []);

  // Hold the redirect until settings resolve: `undefined` means still loading,
  // only a settled `false` bounces to the overview.
  if (newslettersEnabled === false) {
    return <Navigate to="/analytics" />;
  }

  return (
    <StatsLayout>
      <StatsHeader newsletters={newslettersData?.newsletters} />
      <StatsView isLoading={false} loadingComponent={<></>}>
        <>
          <Card
            className={admin7Design ? 'bg-transparent' : undefined}
            data-testid="newsletters-card"
            variant={admin7Design ? 'plain' : 'outline'}
          >
            <CardContent
              className={admin7Design ? 'border-0' : 'analytics-phone:px-4 analytics-phone:pb-4'}
            >
              <NewsletterKPIs
                admin7Design={admin7Design}
                avgsData={avgsData}
                clickError={
                  isClicksError ? 'Unable to load click statistics. Please try again.' : undefined
                }
                initialTab={initialTab}
                isAvgsLoading={isNewsletterStatsLoading}
                isClicksLoading={isClicksLoading}
                isLoading={isKPIsLoading}
                periodError={
                  isNewsletterStatsError
                    ? newsletterStatsError instanceof UnsupportedNewsletterPaginationError
                      ? 'Update Ghost to see newsletter statistics for the whole period.'
                      : 'Unable to load newsletter statistics. Please try again.'
                    : undefined
                }
                subscribersData={subscribersData}
                totals={totals}
                onRetryClickStats={() => {
                  void refetchClicks();
                }}
                onRetryPeriodStats={() => {
                  void refetchNewsletterStats();
                }}
              />
            </CardContent>
          </Card>
          <TopNewslettersTable
            range={range}
            selectedNewsletterId={selectedNewsletterId}
            shouldFetchStats={!!shouldFetchStats}
          />
        </>
      </StatsView>
    </StatsLayout>
  );
};

// Export the component directly now that we handle the feature flag in routes.tsx
export default Newsletters;
