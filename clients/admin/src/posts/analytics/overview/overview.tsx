import DisabledSourcesIndicator from '@/shared/analytics/disabled-sources-indicator';
import GiftLinkModal from '@/posts/analytics/modals/gift-link-modal';
import KpiCard, {
  KpiCardContent,
  KpiCardLabel,
  KpiCardValue,
} from '@/posts/analytics/components/kpi-card';
import NewsletterOverview from './components/newsletter-overview';
import PostAnalyticsContent from '@/posts/analytics/components/post-analytics-content';
import PostAnalyticsHeader from '@/posts/analytics/components/post-analytics-header';
import WebOverview from './components/web-overview';
import {
  BarChartLoadingIndicator,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Skeleton,
} from '@tryghost/shade/components';
import { KPI_METRICS } from '@/posts/analytics/web/components/kpi-metrics';
import { type KpiDataItem } from '@/posts/analytics/utils/kpi-helpers';
import { LucideIcon, formatNumber } from '@tryghost/shade/utils';
import { type Post, usePostAnalytics } from '@/posts/analytics/providers/post-analytics-context';
import { STATS_RANGES } from '@/shared/analytics/constants';
import {
  centsToDollars,
  formatQueryDate,
  getEffectiveChartRange,
  getRangeDates,
  getRangeForStartDate,
  sanitizeChartData,
} from '@/shared/analytics/chart-helpers';
import { isPublishedOnly, useNavigate, useTinybirdQuery } from '@tryghost/admin-x-framework';
import { useActiveGiftLink } from '@tryghost/admin-x-framework/api/gift-links';
import { useAnalyticsData } from '@/shared/analytics/use-analytics-data';
import {
  useEmailTrackClicks,
  useEmailTrackOpens,
  useMembersTrackSources,
  usePaidMembersEnabled,
  useWebAnalyticsEnabled,
} from '@tryghost/admin-x-framework/api/settings';
import { useCanManageGiftLink } from '@/posts/analytics/hooks/use-can-manage-gift-link';
import { useEffect, useMemo, useState } from 'react';
import { useGiftLinkUsage } from '@/posts/analytics/hooks/use-gift-link-usage';
import { usePostReferrers } from '@/posts/analytics/hooks/use-post-referrers';
import { useEmailSendingStatusContext } from '@/posts/analytics/email-sending-status/email-sending-status-context';

const Overview: React.FC = () => {
  const navigate = useNavigate();
  const { statsConfig, isLoading: isConfigLoading } = useAnalyticsData();
  const { post, isPostLoading, postId } = usePostAnalytics();
  const { totals, isLoading: isTotalsLoading, currencySymbol } = usePostReferrers(postId);
  const emailTrackClicksEnabled = useEmailTrackClicks();
  const emailTrackOpensEnabled = useEmailTrackOpens();
  const membersTrackSources = useMembersTrackSources();
  const paidMembersEnabled = usePaidMembersEnabled();
  const webAnalyticsEnabled = useWebAnalyticsEnabled();
  const { hasNewsletterAnalytics, isStatusLoading } = useEmailSendingStatusContext();

  // Gift link card: only for eligible posts. Read the active link (without
  // minting) to scope the usage count to the current token, matching the modal.
  const canManageGiftLink = useCanManageGiftLink(post);
  const {
    token: giftToken,
    isLoading: giftTokenLoading,
    error: giftTokenError,
  } = useActiveGiftLink(postId, { enabled: canManageGiftLink });
  const {
    usage: giftLinkUsage,
    loading: giftLinkUsageLoading,
    error: giftLinkUsageError,
  } = useGiftLinkUsage({
    postUuid: post?.uuid,
    token: giftToken,
    tokenLoading: giftTokenLoading,
    tokenError: giftTokenError,
    enabled: canManageGiftLink,
  });
  const [isGiftLinkOpen, setIsGiftLinkOpen] = useState(false);

  // Calculate chart range based on days between today and post publication date
  const chartRange = useMemo(() => {
    if (!post?.published_at) {
      return STATS_RANGES.allTime.value; // Fallback if no publication date
    }
    const calculatedRange = getRangeForStartDate(post.published_at);
    return calculatedRange;
  }, [post?.published_at]);

  const {
    startDate: chartStartDate,
    endDate: chartEndDate,
    timezone: chartTimezone,
  } = getRangeDates(chartRange);

  // Params for KPI data (both chart and totals)
  const params = useMemo(() => {
    const baseParams = {
      site_uuid: statsConfig?.id || '',
      date_from: formatQueryDate(chartStartDate),
      date_to: formatQueryDate(chartEndDate),
      timezone: chartTimezone,
      post_uuid: '',
    };

    if (!isPostLoading && post?.uuid) {
      return {
        ...baseParams,
        post_uuid: post.uuid,
      };
    }

    return baseParams;
  }, [isPostLoading, post, statsConfig?.id, chartStartDate, chartEndDate, chartTimezone]);

  const { data: chartData, loading: chartLoading } = useTinybirdQuery({
    endpoint: 'api_kpis',
    statsConfig,
    params,
  });

  // Calculate total visitors as a number for WebOverview component
  const totalVisitors = useMemo(() => {
    if (!chartData?.length) {
      return 0;
    }
    return chartData.reduce((sum, item) => {
      const visits = Number(item.visits);
      return sum + (isNaN(visits) ? 0 : visits);
    }, 0);
  }, [chartData]);

  // Process chart data for WebOverview
  const currentMetric = KPI_METRICS.visits;
  const displayChartRange = getEffectiveChartRange(chartRange, (chartData as KpiDataItem[]) || [], {
    fieldName: currentMetric.dataKey as keyof KpiDataItem,
  });
  const processedChartData = sanitizeChartData<KpiDataItem>(
    (chartData as KpiDataItem[]) || [],
    chartRange,
    currentMetric.dataKey as keyof KpiDataItem,
    'sum',
  )?.map((item: KpiDataItem) => {
    const value = Number(item[currentMetric.dataKey]);
    return {
      date: String(item.date),
      value,
      formattedValue: currentMetric.formatter(value),
      label: currentMetric.label,
    };
  });

  // Get sources data
  const { data: sourcesData, loading: isSourcesLoading } = useTinybirdQuery({
    endpoint: 'api_top_sources',
    statsConfig,
    params,
  });

  const kpiIsLoading = isConfigLoading || isTotalsLoading || isPostLoading || chartLoading;
  const chartIsLoading = isPostLoading || isConfigLoading || chartLoading;

  const showNewsletterSection =
    hasNewsletterAnalytics && emailTrackOpensEnabled && emailTrackClicksEnabled;
  const showWebSection = !post?.email_only && webAnalyticsEnabled;
  const showGrowthSection = membersTrackSources;
  const showGiftLinkCard = Boolean(canManageGiftLink && post && webAnalyticsEnabled);

  // Redirect to Growth tab if this is a published-only post with web analytics disabled
  // Only redirect if Growth section is available
  useEffect(() => {
    if (
      !isPostLoading &&
      post &&
      isPublishedOnly(post) &&
      !webAnalyticsEnabled &&
      showGrowthSection
    ) {
      navigate(`/posts/analytics/${postId}/growth`, { replace: true });
    }
  }, [isPostLoading, post, webAnalyticsEnabled, navigate, postId, showGrowthSection]);

  // First we have to wait for the post to be loaded to determine what sections (web, newsletter etc.) should be displayed
  if (isPostLoading) {
    return <BarChartLoadingIndicator />;
  }

  return (
    <>
      <PostAnalyticsHeader currentTab="Overview" />
      <PostAnalyticsContent>
        <div className="flex flex-col gap-6 lg:grid lg:grid-cols-2 analytics-phone:gap-4">
          {showWebSection && (
            <WebOverview
              chartData={processedChartData}
              isLoading={chartIsLoading || kpiIsLoading || isSourcesLoading}
              isNewsletterShown={showNewsletterSection}
              range={displayChartRange}
              sourcesData={sourcesData}
              visitors={totalVisitors}
            />
          )}
          {showNewsletterSection && (
            <NewsletterOverview
              isNewsletterStatsLoading={isPostLoading || isStatusLoading}
              isWebShown={showWebSection}
              post={post as Post}
            />
          )}
          {(showGrowthSection || showGiftLinkCard) && (
            <div className="col-span-2 flex flex-col gap-6 lg:grid lg:grid-cols-3 analytics-phone:gap-4">
              {showGrowthSection && (
                <Card
                  className={`group overflow-hidden p-0 ${showGiftLinkCard ? 'lg:col-span-2' : 'lg:col-span-3'}`}
                  data-testid="growth"
                >
                  <div className="relative flex items-center justify-between gap-6 analytics-phone:gap-4">
                    <CardHeader className="analytics-phone:p-4">
                      <CardTitle className="flex items-center gap-1.5 text-lg">
                        <LucideIcon.Sprout size={16} strokeWidth={1.5} />
                        Growth
                      </CardTitle>
                    </CardHeader>
                    <Button
                      className="absolute right-6 translate-x-10 opacity-0 transition-all duration-200 group-hover:translate-x-0 group-hover:opacity-100 focus-visible:translate-x-0 focus-visible:opacity-100 analytics-phone:right-4 analytics-phone:translate-x-0"
                      size="sm"
                      variant="subtle"
                      onClick={() => {
                        navigate(`/posts/analytics/${postId}/growth`);
                      }}
                    >
                      View more →
                    </Button>
                  </div>
                  <CardContent className="flex flex-col gap-6 px-0 md:grid md:grid-cols-3 md:items-stretch md:gap-0 analytics-phone:gap-4 analytics-phone:pb-4">
                    {kpiIsLoading ? (
                      Array.from({ length: 3 }, (_, i) => (
                        <div
                          key={i}
                          className="h-[98px] gap-1 border-r px-6 py-5 last:border-r-0 analytics-phone:border-r-0 analytics-phone:px-4"
                        >
                          <Skeleton className="w-2/3" />
                          <Skeleton className="h-7 w-12" />
                        </div>
                      ))
                    ) : (
                      <>
                        <KpiCard className="grow gap-1 py-0 analytics-phone:border-r-0 analytics-phone:px-4">
                          <KpiCardLabel>Free members</KpiCardLabel>
                          <KpiCardContent>
                            <KpiCardValue className="text-[2.2rem]">
                              {formatNumber(totals?.free_members || 0)}
                            </KpiCardValue>
                          </KpiCardContent>
                        </KpiCard>
                        {paidMembersEnabled && (
                          <>
                            <KpiCard className="grow gap-1 py-0 analytics-phone:border-r-0 analytics-phone:px-4">
                              <KpiCardLabel>Paid members</KpiCardLabel>
                              <KpiCardContent>
                                <KpiCardValue className="text-[2.2rem]">
                                  {formatNumber(totals?.paid_members || 0)}
                                </KpiCardValue>
                              </KpiCardContent>
                            </KpiCard>
                            <KpiCard className="grow gap-1 py-0 analytics-phone:border-r-0 analytics-phone:px-4">
                              <KpiCardLabel>MRR impact</KpiCardLabel>
                              <KpiCardContent>
                                <KpiCardValue className="text-[2.2rem]">
                                  {currencySymbol}
                                  {formatNumber(centsToDollars(totals?.mrr || 0))}
                                </KpiCardValue>
                              </KpiCardContent>
                            </KpiCard>
                          </>
                        )}
                      </>
                    )}
                  </CardContent>
                </Card>
              )}
              {showGiftLinkCard && (
                <Card
                  className={`group/datalist overflow-hidden ${showGrowthSection ? 'lg:col-span-1' : 'lg:col-span-3'}`}
                  data-testid="gift-link-card"
                >
                  <div className="relative flex items-center justify-between gap-6 analytics-phone:gap-4">
                    <CardHeader className="analytics-phone:p-4">
                      <CardTitle className="flex items-center gap-1.5 text-lg">
                        <LucideIcon.Gift size={16} strokeWidth={1.5} />
                        Gift link
                      </CardTitle>
                    </CardHeader>
                    <Button
                      className="absolute right-6 translate-x-10 opacity-0 transition-all duration-300 group-hover/datalist:translate-x-0 group-hover/datalist:opacity-100 focus-visible:translate-x-0 focus-visible:opacity-100 analytics-phone:right-4 analytics-phone:translate-x-0"
                      size="sm"
                      variant="subtle"
                      onClick={() => setIsGiftLinkOpen(true)}
                    >
                      <LucideIcon.Share />
                      Share
                    </Button>
                  </div>
                  {!giftLinkUsageLoading && !giftLinkUsageError && (
                    <CardContent className="flex flex-col gap-1 analytics-phone:px-4 analytics-phone:pb-4">
                      <span className="text-sm text-muted-foreground">Visitors</span>
                      <span
                        className="text-[2.2rem] leading-none font-semibold"
                        data-testid="gift-link-card-visitors"
                      >
                        {formatNumber(giftLinkUsage?.visits ?? 0)}
                      </span>
                    </CardContent>
                  )}
                </Card>
              )}
            </div>
          )}
          {!showWebSection && !showNewsletterSection && !showGrowthSection && !showGiftLinkCard && (
            <DisabledSourcesIndicator className="col-span-2 py-20" />
          )}
        </div>
      </PostAnalyticsContent>
      {showGiftLinkCard && (
        <GiftLinkModal
          key={postId}
          open={isGiftLinkOpen}
          postId={postId}
          source="gift-link-card"
          onOpenChange={setIsGiftLinkOpen}
        />
      )}
    </>
  );
};

export default Overview;
