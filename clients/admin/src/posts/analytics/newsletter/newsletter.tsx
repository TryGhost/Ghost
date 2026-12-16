import { cn } from '@tryghost/shade/utils';
import { useFeatureFlag } from '@tryghost/admin-x-framework/hooks';
import {
  AnalyticsDataList as DataList,
  AnalyticsDataListBar as DataListBar,
  AnalyticsDataListRow as DataListRow,
  AnalyticsDataListItemContent as DataListItemContent,
  AnalyticsDataListItemValue as DataListItemValue,
} from '@/shared/analytics/compact-data-list';
import Feedback from './components/feedback';
import PendingSendEmpty from '@/posts/analytics/email-sending-status/pending-send-empty';
import KpiCard, {
  KpiCardContent,
  KpiCardLabel,
  KpiCardMoreButton,
  KpiCardValue,
  PostKpi,
} from '@/posts/analytics/components/kpi-card';
import PostAnalyticsContent from '@/posts/analytics/components/post-analytics-content';
import PostAnalyticsHeader from '@/posts/analytics/components/post-analytics-header';
import {
  BarChartLoadingIndicator,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  DataListItemValueAbs,
  DataListItemValuePerc,
  Input,
  Separator,
  SimplePagination,
  SimplePaginationNavigation,
  SimplePaginationNextButton,
  SimplePaginationPreviousButton,
  SkeletonTable,
  DataListBody,
} from '@tryghost/shade/components';
import { TrafficSectionHeader, VisitorRow, VisitorTable } from '@/shared/analytics/visitor-table';
import { HTable } from '@tryghost/shade/primitives';
import {
  LucideIcon,
  formatNumber,
  formatPercentage,
  useSimplePagination,
} from '@tryghost/shade/utils';
import {
  NewsletterRadialChart,
  type NewsletterRadialChartData,
} from './components/newsletter-radial-chart';
import { type Post, usePostAnalytics } from '@/posts/analytics/providers/post-analytics-context';
import { buildMembersUrl } from '@/members/api';
import { getLinkById } from '@/posts/analytics/utils/link-helpers';
import { useNavigate } from '@tryghost/admin-x-framework';
import { toast } from 'sonner';
import { useBulkEditLinks } from '@tryghost/admin-x-framework/api/links';
import { useEmailTrackClicks, useEmailTrackOpens } from '@tryghost/admin-x-framework/api/settings';
import { useEffect, useMemo, useRef, useState } from 'react';
import { usePostNewsletterStats } from '@/posts/analytics/hooks/use-post-newsletter-stats';
import { useResponsiveChartSize } from '@/posts/analytics/hooks/use-responsive-chart-size';
import { useEmailSendingStatusContext } from '@/posts/analytics/email-sending-status/email-sending-status-context';

const FunnelArrow: React.FC = () => {
  return (
    <div className="absolute top-1/2 -right-4 z-10 hidden size-8 -translate-y-1/2 items-center justify-center rounded-full border bg-background text-muted-foreground md:visible! md:flex!">
      <LucideIcon.ChevronRight className="ml-0.5" size={16} strokeWidth={1.5} />
    </div>
  );
};

interface BlockTooltipProps {
  averageColor: string;
  dataColor: string;
  value: string;
  avgValue: string;
}

const BlockTooltip: React.FC<BlockTooltipProps> = ({
  averageColor,
  dataColor,
  value,
  avgValue,
}) => {
  return (
    <div className="absolute top-6 left-1/2 z-50 flex w-[200px] -translate-x-1/2 flex-col items-stretch gap-1.5 rounded-md bg-background px-4 py-2 text-sm opacity-0 shadow-md transition-all group-hover/block:top-3 group-hover/block:opacity-100">
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-2 text-muted-foreground">
          <div
            className="size-2 rounded-full bg-chart-blue opacity-50"
            style={{
              backgroundColor: dataColor,
            }}
          ></div>
          This newsletter
        </div>
        <div className="text-right font-mono">{value}</div>
      </div>
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-2 text-muted-foreground">
          <div
            className="size-2 rounded-full opacity-80"
            style={{ backgroundColor: averageColor }}
          />
          Average
        </div>
        <div className="text-right font-mono">{avgValue}</div>
      </div>
    </div>
  );
};

const Newsletter: React.FC = () => {
  const admin7Design = useFeatureFlag('admin7Design');
  const mobile = useFeatureFlag('admin7Mobile');
  const navigate = useNavigate();
  const [editingLinkId, setEditingLinkId] = useState<string | null>(null);
  const [editedUrl, setEditedUrl] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const containerRef = useRef<HTMLSpanElement>(null);
  const ITEMS_PER_PAGE = 10;
  const { chartSize } = useResponsiveChartSize();
  const compactCharts = mobile && chartSize === 'sm';
  const emailTrackClicksEnabled = useEmailTrackClicks();
  const emailTrackOpensEnabled = useEmailTrackOpens();
  const { hasNewsletterAnalytics, isNewsletterDataHidden, isStatusLoading } =
    useEmailSendingStatusContext();

  // Use shared post data from context
  const { post, isPostLoading, postId } = usePostAnalytics();
  const navigateToMembers = (filter: string) => navigate(buildMembersUrl({ filter }));
  const typedPost = post as Post;
  const showNewsletterSection = hasNewsletterAnalytics;

  useEffect(() => {
    // Redirect to overview if the post wasn't sent as a newsletter
    if (!isPostLoading && !isStatusLoading && !showNewsletterSection) {
      navigate(`/posts/analytics/${postId}`);
    }
  }, [navigate, postId, isPostLoading, isStatusLoading, showNewsletterSection]);

  // Link polling pauses while a link is being edited so the list doesn't
  // re-sort under the edit field.
  const {
    stats,
    averageStats,
    topLinks,
    isLoading: isNewsletterStatsLoading,
    refetchTopLinks,
  } = usePostNewsletterStats({ pauseLinkPolling: editingLinkId !== null });
  const { mutate: editLinks } = useBulkEditLinks();

  // Calculate feedback stats from the post data
  const feedbackStats = useMemo(() => {
    if (!typedPost?.count) {
      return {
        positiveFeedback: 0,
        negativeFeedback: 0,
        totalFeedback: 0,
      };
    }

    const positiveFeedback = typedPost.count.positive_feedback || 0;
    const negativeFeedback = typedPost.count.negative_feedback || 0;
    const totalFeedback = positiveFeedback + negativeFeedback;

    return {
      positiveFeedback,
      negativeFeedback,
      totalFeedback,
    };
  }, [typedPost]);

  // Check if feedback is enabled for the newsletter
  const isFeedbackEnabled = useMemo(() => {
    return typedPost?.newsletter?.feedback_enabled === true;
  }, [typedPost]);

  // Determine if feedback component should be shown
  const shouldShowFeedback = useMemo(() => {
    // Show feedback if there's any feedback data, regardless of feedback_enabled setting
    if (feedbackStats.totalFeedback > 0) {
      return true;
    }

    // Show feedback if feedback is enabled (even if no feedback yet)
    return isFeedbackEnabled;
  }, [feedbackStats.totalFeedback, isFeedbackEnabled]);

  const handleEdit = (linkId: string) => {
    const link = getLinkById(topLinks, linkId);
    if (link) {
      setEditingLinkId(linkId);
      setEditedUrl(link.link.to);
    }
  };

  const handleUpdate = () => {
    if (!editingLinkId) {
      return;
    }
    const link = getLinkById(topLinks, editingLinkId);
    if (!link) {
      return;
    }
    const trimmedUrl = editedUrl.trim();
    if (trimmedUrl === '' || trimmedUrl === link.link.to) {
      setEditingLinkId(null);
      setEditedUrl('');
      return;
    }
    editLinks(
      {
        originalUrl: link.link.originalTo,
        editedUrl,
        postId,
      },
      {
        onSuccess: () => {
          setEditingLinkId(null);
          setEditedUrl('');
          void refetchTopLinks();
        },
        onError: () => {
          toast.error('Couldn’t update the link. Please try again.');
        },
      },
    );
  };

  // Pagination for topLinks
  const {
    totalPages,
    paginatedData: paginatedTopLinks,
    nextPage,
    previousPage,
    hasNextPage,
    hasPreviousPage,
  } = useSimplePagination({
    data: topLinks,
    itemsPerPage: ITEMS_PER_PAGE,
  });

  useEffect(() => {
    if (editingLinkId && inputRef.current) {
      inputRef.current.focus();
      const link = getLinkById(topLinks, editingLinkId);

      const handleClickOutside = (event: MouseEvent) => {
        if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
          if (editedUrl === link?.link.to) {
            setEditingLinkId(null);
            setEditedUrl('');
          }
        }
      };

      document.addEventListener('mousedown', handleClickOutside);
      return () => {
        document.removeEventListener('mousedown', handleClickOutside);
      };
    }
  }, [editingLinkId, editedUrl, topLinks]);

  const isLoading = isNewsletterStatsLoading || isPostLoading || isStatusLoading;
  const showClicksCard = emailTrackClicksEnabled && !isNewsletterDataHidden;
  const noValue = <span className="font-normal text-muted-foreground">&ndash;</span>;

  const newsletterMetrics = [
    {
      enabled: true,
      label: 'Sent',
      count: stats.sent,
      filter: 'emails',
      color: 'var(--chart-purple)',
      fill: 'url(#gradientPurple)',
      rate: 1,
      rateLabel: 'Sent',
    },
    {
      enabled: emailTrackOpensEnabled,
      label: 'Opened',
      count: stats.opened,
      filter: 'opened_emails',
      color: 'var(--chart-blue)',
      fill: 'url(#gradientBlue)',
      rate: stats.openedRate,
      rateLabel: 'Open rate',
      average: averageStats.openedRate,
    },
    {
      enabled: emailTrackClicksEnabled,
      label: 'Clicked',
      count: stats.clicked,
      filter: 'clicked_links',
      color: 'var(--chart-teal)',
      fill: 'url(#gradientTeal)',
      rate: stats.clickedRate,
      rateLabel: 'Click rate',
      average: averageStats.clickedRate,
    },
  ].filter((metric) => metric.enabled);

  let chartHeaderClass = 'grid-cols-3';
  let chartClass =
    'aspect-[16/10] w-full max-w-[320px] sm:aspect-[2/1] md:aspect-[10/14] md:max-w-none lg:aspect-square';

  if (!emailTrackClicksEnabled || !emailTrackOpensEnabled) {
    chartHeaderClass = 'grid-cols-2';
    chartClass =
      'aspect-[16/10] w-full max-w-[320px] sm:aspect-[2/1] md:aspect-square md:max-w-none lg:aspect-[15/10]';
  }
  if (!emailTrackClicksEnabled && !emailTrackOpensEnabled) {
    chartHeaderClass = 'grid-cols-1';
    chartClass =
      'aspect-square w-full sm:aspect-[16/10] md:max-w-[320px] md:max-h-[320px] lg:aspect-[12/10]';
  }

  const linkRows = paginatedTopLinks?.map((link) => {
    const percentage = stats.clicked > 0 ? Math.min(link.count / stats.clicked, 1) : 0;
    const linkId = link.link.link_id;
    const title = link.link.title;
    const url = link.link.to;
    const edited = link.link.edited;

    const linkContent =
      editingLinkId === linkId ? (
        <span
          ref={containerRef}
          className={cn(
            'flex w-full items-center gap-2',
            admin7Design && 'min-w-0',
            mobile && 'max-lg:@max-[800px]/traffic:min-w-0',
          )}
        >
          <Input
            ref={inputRef}
            aria-label="Link URL"
            className="z-50 h-7 w-full min-w-0 border-border bg-background text-sm"
            value={editedUrl}
            onChange={(e) => setEditedUrl(e.target.value)}
          />
          <Button
            aria-label="Update"
            className={
              admin7Design
                ? 'shrink-0 @max-[480px]/visitors:size-7 @max-[480px]/visitors:p-0'
                : mobile
                  ? 'max-lg:@max-[800px]/traffic:size-7 max-lg:@max-[800px]/traffic:shrink-0 max-lg:@max-[800px]/traffic:rounded-full max-lg:@max-[800px]/traffic:p-0 max-lg:@max-[800px]/traffic:[&_svg]:size-3.5! max-lg:@max-[800px]/traffic:[&_svg]:stroke-[1.75]!'
                  : undefined
            }
            size="sm"
            onClick={handleUpdate}
          >
            <span
              className={
                admin7Design
                  ? '@max-[480px]/visitors:hidden'
                  : mobile
                    ? 'max-lg:@max-[800px]/traffic:hidden'
                    : undefined
              }
            >
              Update
            </span>
            {admin7Design ? (
              <LucideIcon.Check className="@[480px]/visitors:hidden" />
            ) : (
              mobile && <LucideIcon.Check className="hidden max-lg:@max-[800px]/traffic:block" />
            )}
          </Button>
        </span>
      ) : (
        <>
          <Button
            aria-label="Edit link"
            className={cn('mr-2 shrink-0', mobile && 'max-lg:@max-[800px]/traffic:mr-1')}
            size="icon-sm"
            title="Edit link"
            variant={admin7Design ? 'ghost' : 'subtle'}
            onClick={() => handleEdit(linkId)}
          >
            <LucideIcon.Pen />
          </Button>
          <a
            className="block truncate font-medium hover:underline"
            href={url}
            rel="noreferrer"
            target="_blank"
            title={title}
          >
            {title}
          </a>
          {edited && (
            <span
              className={
                admin7Design
                  ? 'ml-1 shrink-0 text-base text-muted-foreground'
                  : 'ml-1 text-gray-500'
              }
            >
              (edited)
            </span>
          )}
        </>
      );
    if (admin7Design) {
      return (
        <VisitorRow
          key={linkId}
          name={<span className="relative flex min-w-0 flex-1 items-center">{linkContent}</span>}
          percentage={percentage}
          truncateName={false}
          visits={link.count || 0}
        />
      );
    }
    return (
      <DataListRow key={linkId}>
        {editingLinkId !== linkId && (
          <DataListBar
            style={{
              width: `${percentage ? Math.round(percentage * 100) : 0}%`,
            }}
          />
        )}
        <DataListItemContent
          className={cn(
            'w-full',
            mobile && 'max-lg:@max-[800px]/traffic:py-1 max-lg:@max-[800px]/traffic:pl-1',
            mobile && editingLinkId === linkId && 'max-lg:@max-[800px]/traffic:pl-0',
          )}
        >
          {linkContent}
        </DataListItemContent>
        <DataListItemValue>
          <DataListItemValueAbs>{formatNumber(link.count || 0)}</DataListItemValueAbs>
          <DataListItemValuePerc>{formatPercentage(percentage)}</DataListItemValuePerc>
        </DataListItemValue>
      </DataListRow>
    );
  });
  const showBothTables = shouldShowFeedback && showClicksCard;
  const averageColor = admin7Design ? 'var(--chart-darkgray)' : 'var(--chart-gray)';

  const metrics = newsletterMetrics.map(
    ({ label, count, filter, color, fill, rate, rateLabel, average }, index) => {
      const viewMembers = () => navigateToMembers(`${filter}.post_id:${postId}`);
      const value = isNewsletterDataHidden ? noValue : formatNumber(count);
      const data: NewsletterRadialChartData[] = [];
      if (average !== undefined) {
        data.push({
          datatype: 'Average',
          value: average,
          fill: averageColor,
          color: averageColor,
        });
      }
      data.push({
        datatype: average === undefined ? label : 'This newsletter',
        value: rate,
        fill,
        color,
      });

      const hasNext = index < newsletterMetrics.length - 1;
      const chart = (
        <div
          key={label}
          className={
            admin7Design
              ? 'group/block relative pt-5'
              : cn(
                  'relative px-6',
                  hasNext && 'md:border-r',
                  average !== undefined &&
                    'group/block transition-all hover:bg-muted/25 analytics-phone:hover:bg-transparent',
                )
          }
        >
          {average !== undefined && (
            <BlockTooltip
              averageColor={averageColor}
              avgValue={formatPercentage(average)}
              dataColor={color}
              value={formatPercentage(rate)}
            />
          )}
          <NewsletterRadialChart
            className={
              admin7Design
                ? 'aspect-square w-full max-w-[224px]'
                : cn(chartClass, compactCharts && 'md:aspect-square')
            }
            config={{
              percentage: { label },
              Average: { label: 'Average' },
              'This newsletter': { label: 'This newsletter' },
            }}
            data={data}
            fitToContainer={compactCharts}
            percentageLabel={rateLabel}
            percentageValue={formatPercentage(rate)}
            size={chartSize}
            thin={admin7Design}
            tooltip={false}
          />
          {admin7Design && average !== undefined && (
            <p className="hidden text-center text-sm text-muted-foreground pointer-coarse:block">
              Average {formatPercentage(average)}
            </p>
          )}
          {!admin7Design && hasNext && <FunnelArrow />}
        </div>
      );
      return { label, value, viewMembers, chart, color };
    },
  );

  return (
    <>
      <PostAnalyticsHeader currentTab="Newsletter" />
      <PostAnalyticsContent>
        <div
          className={
            admin7Design
              ? cn(
                  'grid grid-cols-1 gap-x-[clamp(32px,3vw,48px)] gap-y-[clamp(40px,3.8vw,64px)]',
                  showBothTables && '@[900px]/stats:grid-cols-2',
                )
              : cn(
                  'grid grid-cols-1 gap-6 analytics-phone:gap-4',
                  showBothTables && 'lg:grid-cols-2',
                )
          }
        >
          {admin7Design ? (
            <section className="col-span-full">
              {isLoading && !isNewsletterDataHidden ? (
                <div className="h-[25vw]">
                  <BarChartLoadingIndicator />
                </div>
              ) : (
                <>
                  <div
                    className={cn(
                      'grid gap-6 @[900px]/stats:gap-8',
                      newsletterMetrics.length === 3 && '@[560px]/stats:grid-cols-3',
                      newsletterMetrics.length === 2 && '@[380px]/stats:grid-cols-2',
                    )}
                  >
                    {metrics.map(({ label, value, viewMembers, chart }) => (
                      <div key={label} className="min-w-0">
                        <PostKpi
                          label={label}
                          value={value}
                          onViewMembers={isNewsletterDataHidden ? undefined : viewMembers}
                        />
                        {!isNewsletterDataHidden && chart}
                      </div>
                    ))}
                  </div>
                  <PendingSendEmpty
                    description="You'll see sends, opens and clicks here once it finishes"
                    title="Your newsletter is being sent"
                  />
                </>
              )}
            </section>
          ) : (
            <Card className={showBothTables ? 'lg:col-span-2' : ''}>
              <CardHeader className="hidden">
                <CardTitle>Newsletters</CardTitle>
                <CardDescription className={mobile ? 'max-sm:text-pretty' : undefined}>
                  How did this post perform
                </CardDescription>
              </CardHeader>
              {isLoading && !isNewsletterDataHidden ? (
                <CardContent className="h-[25vw] p-6 analytics-phone:p-4">
                  <BarChartLoadingIndicator />
                </CardContent>
              ) : (
                <CardContent className="p-0">
                  <div
                    className={`grid ${chartHeaderClass} items-stretch border-b ${isNewsletterDataHidden ? 'pointer-events-none opacity-40' : ''}`}
                  >
                    {metrics.map(({ label, value, viewMembers, color }) => (
                      <KpiCard key={label} className="p-3 md:px-6 md:py-5">
                        {!isNewsletterDataHidden && (
                          <KpiCardMoreButton onClick={viewMembers}>
                            View members &rarr;
                          </KpiCardMoreButton>
                        )}
                        <KpiCardLabel onClick={viewMembers}>
                          <div
                            className="ml-0.5 size-[9px] rounded-full opacity-50"
                            style={{ backgroundColor: color }}
                          />
                          {label}
                        </KpiCardLabel>
                        <KpiCardContent>
                          <KpiCardValue className="text-xl leading-none sm:text-2xl md:text-[2.6rem]">
                            {value}
                          </KpiCardValue>
                        </KpiCardContent>
                      </KpiCard>
                    ))}
                  </div>
                  <PendingSendEmpty
                    description="You'll see sends, opens and clicks here once it finishes"
                    title="Your newsletter is being sent"
                  >
                    <div
                      className={`mx-auto grid grid-cols-1 items-center justify-center gap-4 transition-all md:gap-0 ${compactCharts ? '[&>div]:px-4 md:[&>div]:px-2' : ''} ${chartHeaderClass === 'grid-cols-2' && 'md:grid-cols-2'} ${chartHeaderClass === 'grid-cols-3' && 'md:grid-cols-3'}`}
                    >
                      {metrics.map(({ chart }) => chart)}
                    </div>
                  </PendingSendEmpty>
                </CardContent>
              )}
            </Card>
          )}

          {shouldShowFeedback && <Feedback feedbackStats={feedbackStats} />}

          {showClicksCard && (
            <Card
              className={admin7Design ? 'min-w-0' : 'group/datalist overflow-hidden'}
              data-testid="newsletter-clicks-card"
              variant={admin7Design ? 'plain' : undefined}
            >
              {admin7Design ? (
                <TrafficSectionHeader title="Newsletter clicks" />
              ) : (
                <div
                  className={cn(
                    'flex items-center justify-between p-6',
                    mobile && 'max-sm:items-start max-sm:gap-3 max-sm:p-4',
                  )}
                >
                  <CardHeader className="p-0">
                    <CardTitle>Newsletter clicks</CardTitle>
                    <CardDescription className={mobile ? 'max-sm:text-pretty' : undefined}>
                      Which links resonated with your readers
                    </CardDescription>
                  </CardHeader>
                  <HTable className={cn('mr-2', mobile && 'max-sm:shrink-0 max-sm:self-end')}>
                    Members
                  </HTable>
                </div>
              )}
              {isLoading ? (
                <CardContent
                  className={
                    admin7Design
                      ? 'border-b-0'
                      : 'p-6 pt-0 analytics-phone:px-4 analytics-phone:pb-4'
                  }
                >
                  {!admin7Design && <Separator />}
                  <SkeletonTable className="mt-6" />
                </CardContent>
              ) : (
                <CardContent
                  className={
                    admin7Design ? 'border-b-0' : cn('pb-0', mobile && 'max-sm:px-4 max-sm:pb-4')
                  }
                >
                  {!admin7Design && <Separator />}
                  {(admin7Design ? paginatedTopLinks?.length : topLinks.length) ? (
                    admin7Design ? (
                      <VisitorTable label="Link" valueLabel="Members">
                        {linkRows}
                      </VisitorTable>
                    ) : (
                      <DataList>
                        <DataListBody>{linkRows}</DataListBody>
                      </DataList>
                    )
                  ) : (
                    <div className="py-20 text-center text-sm text-gray-700 analytics-phone:px-4 analytics-phone:py-12">
                      You have no links in your post.
                    </div>
                  )}
                </CardContent>
              )}

              {!isLoading && topLinks.length > 1 && (
                <CardFooter
                  className={
                    admin7Design ? 'pt-3 pb-0' : mobile ? 'max-sm:px-4 max-sm:pb-4' : undefined
                  }
                >
                  <div
                    className={cn(
                      'flex w-full items-start justify-between gap-3',
                      (admin7Design || mobile) && 'max-sm:flex-wrap',
                    )}
                  >
                    <div
                      className={cn(
                        admin7Design
                          ? 'mt-2 flex items-start gap-2 pl-2 text-sm text-muted-foreground'
                          : 'mt-2 flex items-start gap-2 pl-4 text-sm text-green',
                        !admin7Design && mobile && 'max-sm:pl-0',
                      )}
                    >
                      {admin7Design ? (
                        <span className="grid h-[1lh] w-7 shrink-0 place-items-center">
                          <LucideIcon.ArrowUp size={16} strokeWidth={1.5} />
                        </span>
                      ) : (
                        <LucideIcon.ArrowUp size={20} strokeWidth={1.5} />
                      )}
                      Sent a broken link? You can update it!
                    </div>
                    {totalPages > 1 && (
                      <SimplePagination className="pb-0">
                        <SimplePaginationNavigation>
                          <SimplePaginationPreviousButton
                            disabled={!hasPreviousPage}
                            onClick={previousPage}
                          />
                          <SimplePaginationNextButton disabled={!hasNextPage} onClick={nextPage} />
                        </SimplePaginationNavigation>
                      </SimplePagination>
                    )}
                  </div>
                </CardFooter>
              )}
            </Card>
          )}
        </div>
      </PostAnalyticsContent>
    </>
  );
};

export default Newsletter;
