import '@/shaping/explorations/exploration-3/base/web-traffic.css';
import '@/shaping/explorations/exploration-3/web-traffic.css';
import Feedback from '@/posts/analytics/newsletter/components/feedback';
import PendingSendEmpty from '@/posts/analytics/email-sending-status/pending-send-empty';
import { LinkedStat } from './section';
import PostAnalyticsContent from '@/posts/analytics/components/post-analytics-content';
import PostAnalyticsHeader from '@/posts/analytics/components/post-analytics-header';
import {
  BarChartLoadingIndicator,
  Button,
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
  type ChartConfig,
  DataList,
  DataListBar,
  DataListBody,
  DataListItemContent,
  DataListItemValue,
  DataListItemValueAbs,
  DataListItemValuePerc,
  DataListRow,
  Input,
  SimplePagination,
  SimplePaginationNavigation,
  SimplePaginationNextButton,
  SimplePaginationPreviousButton,
  SkeletonTable,
} from '@tryghost/shade/components';
import {
  LucideIcon,
  formatNumber,
  formatPercentage,
  useSimplePagination,
} from '@tryghost/shade/utils';
import {
  NewsletterRadialChart,
  type NewsletterRadialChartData,
} from '@/posts/analytics/newsletter/components/newsletter-radial-chart';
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

// EXPLORATION ONLY — never merge (see src/shaping/README.md).
//
// Exploration 3's post Newsletter: a copy of the real tab (posts/analytics/
// newsletter/newsletter.tsx) with its data and behaviour as they are (the
// funnel charts, link editing, pagination, feedback), laid out in
// Exploration 3's styles. Changes are marked EXPLORATION below; the rest is
// the real tab's code.

const FunnelArrow: React.FC = () => {
  return (
    <div className="absolute top-1/2 -right-4 z-10 hidden size-8 -translate-y-1/2 items-center justify-center rounded-full border bg-background text-muted-foreground md:visible! md:flex!">
      <LucideIcon.ChevronRight className="ml-0.5" size={16} strokeWidth={1.5} />
    </div>
  );
};

interface BlockTooltipProps {
  dataColor: string;
  value: string;
  avgValue: string;
}

const BlockTooltip: React.FC<BlockTooltipProps> = ({ dataColor, value, avgValue }) => {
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
          <div className="size-2 rounded-full bg-chart-gray opacity-80"></div>
          Average
        </div>
        <div className="text-right font-mono">{avgValue}</div>
      </div>
    </div>
  );
};

const Newsletter: React.FC = () => {
  const navigate = useNavigate();
  const [editingLinkId, setEditingLinkId] = useState<string | null>(null);
  const [editedUrl, setEditedUrl] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const ITEMS_PER_PAGE = 10;
  const { chartSize } = useResponsiveChartSize();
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
        editedUrl: editedUrl,
        postId: postId,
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

  // "Sent" Chart
  const sentChartData: NewsletterRadialChartData[] = [
    { datatype: 'Sent', value: 1, fill: 'url(#gradientPurple)', color: 'var(--chart-purple)' },
  ];

  const sentChartConfig = {
    percentage: {
      label: 'O',
    },
    Average: {
      label: 'Average',
    },
    'This newsletter': {
      label: 'This newsletter',
    },
  } satisfies ChartConfig;

  // "Opened" Chart
  const openedChartData: NewsletterRadialChartData[] = [
    {
      datatype: 'Average',
      value: averageStats.openedRate,
      fill: 'url(#gradientGray)',
      color: 'var(--chart-gray)',
    },
    {
      datatype: 'This newsletter',
      value: stats.openedRate,
      fill: 'url(#gradientBlue)',
      color: 'var(--chart-blue)',
    },
  ];

  const openedChartConfig = {
    percentage: {
      label: 'Opened',
    },
    Average: {
      label: 'Average',
    },
    'This newsletter': {
      label: 'This newsletter',
    },
  } satisfies ChartConfig;

  // "Clicked" Chart
  const clickedChartData: NewsletterRadialChartData[] = [
    {
      datatype: 'Average',
      value: averageStats.clickedRate,
      fill: 'url(#gradientGray)',
      color: 'var(--chart-gray)',
    },
    {
      datatype: 'This newsletter',
      value: stats.clickedRate,
      fill: 'url(#gradientTeal)',
      color: 'var(--chart-teal)',
    },
  ];

  const clickedChartConfig = {
    percentage: {
      label: 'Clicked',
    },
    Average: {
      label: 'Average',
    },
    'This newsletter': {
      label: 'This newsletter',
    },
  } satisfies ChartConfig;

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

  return (
    <>
      <PostAnalyticsHeader currentTab="Newsletter" />
      <PostAnalyticsContent className="pt-11">
        {/* EXPLORATION: the real tab out of its cards, in Exploration 3's
            styles, 72px between sections. The numbers as the stat cards'
            (LinkedStat, its label opening those members), the funnel charts
            under them, then the links and feedback as member detail
            sections: Newsletter clicks fills the space, Feedback in a 320px
            column 40px past a hairline. */}
        <div className="flex flex-col gap-18 [--text-section-heading:var(--text-section-heading-lg)]">
          <div className="flex flex-col gap-8">
            {isLoading && !isNewsletterDataHidden ? (
              <div className="flex h-[25vw] items-center justify-center">
                <BarChartLoadingIndicator />
              </div>
            ) : (
              <>
                <div
                  className={`grid grid-cols-1 gap-10 ${chartHeaderClass === 'grid-cols-3' ? 'md:grid-cols-3' : ''} ${chartHeaderClass === 'grid-cols-2' ? 'md:grid-cols-2' : ''} ${isNewsletterDataHidden ? 'pointer-events-none opacity-40' : ''}`}
                >
                  <LinkedStat
                    color="var(--chart-purple)"
                    label="Sent"
                    value={isNewsletterDataHidden ? noValue : formatNumber(stats.sent)}
                    onClick={
                      isNewsletterDataHidden
                        ? undefined
                        : () => navigateToMembers(`emails.post_id:${postId}`)
                    }
                  />
                  {emailTrackOpensEnabled && (
                    <LinkedStat
                      color="var(--chart-blue)"
                      label="Opened"
                      value={isNewsletterDataHidden ? noValue : formatNumber(stats.opened)}
                      onClick={
                        isNewsletterDataHidden
                          ? undefined
                          : () => navigateToMembers(`opened_emails.post_id:${postId}`)
                      }
                    />
                  )}
                  {emailTrackClicksEnabled && (
                    <LinkedStat
                      color="var(--chart-teal)"
                      label="Clicked"
                      value={isNewsletterDataHidden ? noValue : formatNumber(stats.clicked)}
                      onClick={
                        isNewsletterDataHidden
                          ? undefined
                          : () => navigateToMembers(`clicked_links.post_id:${postId}`)
                      }
                    />
                  )}
                </div>
                <PendingSendEmpty
                  description="You'll see sends, opens and clicks here once it finishes"
                  title="Your newsletter is being sent"
                >
                  <div
                    className={`mx-auto grid grid-cols-1 items-center justify-center gap-4 transition-all md:gap-0 ${chartHeaderClass === 'grid-cols-2' && 'md:grid-cols-2'} ${chartHeaderClass === 'grid-cols-3' && 'md:grid-cols-3'}`}
                  >
                    <div
                      className={`relative border-r-0 px-6 ${(emailTrackOpensEnabled || emailTrackClicksEnabled) && 'md:border-r'}`}
                    >
                      <NewsletterRadialChart
                        className={chartClass}
                        config={sentChartConfig}
                        data={sentChartData}
                        percentageLabel="Sent"
                        percentageValue={formatPercentage(1)}
                        size={chartSize}
                        tooltip={false}
                      />
                      {(emailTrackOpensEnabled || emailTrackClicksEnabled) && <FunnelArrow />}
                    </div>

                    {emailTrackOpensEnabled && (
                      <div
                        className={`group/block relative border-r-0 px-6 transition-all hover:bg-muted/25 ${emailTrackClicksEnabled && 'md:border-r'}`}
                      >
                        <BlockTooltip
                          avgValue={formatPercentage(averageStats.openedRate)}
                          dataColor="var(--chart-blue)"
                          value={formatPercentage(stats.openedRate)}
                        />
                        <NewsletterRadialChart
                          className={chartClass}
                          config={openedChartConfig}
                          data={openedChartData}
                          percentageLabel="Open rate"
                          percentageValue={formatPercentage(stats.openedRate)}
                          size={chartSize}
                          tooltip={false}
                        />
                        {emailTrackClicksEnabled && <FunnelArrow />}
                      </div>
                    )}

                    {emailTrackClicksEnabled && (
                      <div className="group/block relative px-6 transition-all hover:bg-muted/25">
                        <BlockTooltip
                          avgValue={formatPercentage(averageStats.clickedRate)}
                          dataColor="var(--chart-teal)"
                          value={formatPercentage(stats.clickedRate)}
                        />
                        <NewsletterRadialChart
                          className={chartClass}
                          config={clickedChartConfig}
                          data={clickedChartData}
                          percentageLabel="Click rate"
                          percentageValue={formatPercentage(stats.clickedRate)}
                          size={chartSize}
                          tooltip={false}
                        />
                      </div>
                    )}
                  </div>
                </PendingSendEmpty>
              </>
            )}
          </div>

          {(showClicksCard || shouldShowFeedback) && (
            <div className="web-open-layout exploration-3-web flex flex-col gap-18 lg:flex-row lg:gap-0">
              {showClicksCard && (
                <div
                  className={`min-w-0 lg:flex-1 ${shouldShowFeedback ? 'lg:border-r lg:border-border lg:pr-10' : ''}`}
                >
                  <Card className="group/datalist overflow-hidden">
                    {/* The title row: the 21px section heading over a hairline
                  (web-traffic.css), its column label at the right */}
                    <div className="flex items-center justify-between gap-6 px-6 pt-6 pb-5">
                      <CardHeader className="p-0">
                        <CardTitle>Newsletter clicks</CardTitle>
                      </CardHeader>
                      <span className="column-label">Members</span>
                    </div>
                    {isLoading ? (
                      <CardContent>
                        <SkeletonTable className="mt-3" />
                      </CardContent>
                    ) : (
                      <CardContent className="pb-0">
                        {topLinks.length > 0 ? (
                          <DataList className="">
                            <DataListBody>
                              {paginatedTopLinks?.map((link) => {
                                const percentage =
                                  stats.clicked > 0 ? Math.min(link.count / stats.clicked, 1) : 0;
                                const linkId = link.link.link_id;
                                const title = link.link.title;
                                const url = link.link.to;
                                const edited = link.link.edited;

                                return (
                                  <DataListRow key={linkId}>
                                    {editingLinkId !== linkId && (
                                      <DataListBar
                                        style={{
                                          width: `${percentage ? Math.round(percentage * 100) : 0}%`,
                                        }}
                                      />
                                    )}
                                    <DataListItemContent className="w-full">
                                      {editingLinkId === linkId ? (
                                        <div
                                          ref={containerRef}
                                          className="flex w-full items-center gap-2"
                                        >
                                          <Input
                                            ref={inputRef}
                                            className="z-50 h-7 w-full border-border bg-background text-sm"
                                            value={editedUrl}
                                            onChange={(e) => setEditedUrl(e.target.value)}
                                          />
                                          <Button size="sm" onClick={handleUpdate}>
                                            Update
                                          </Button>
                                        </div>
                                      ) : (
                                        <>
                                          <Button
                                            aria-label="Edit link"
                                            className="mr-2 shrink-0"
                                            size="icon-sm"
                                            title="Edit link"
                                            variant="subtle"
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
                                            <span className="ml-1 text-gray-500">(edited)</span>
                                          )}
                                        </>
                                      )}
                                    </DataListItemContent>
                                    <DataListItemValue>
                                      <DataListItemValueAbs>
                                        {formatNumber(link.count || 0)}
                                      </DataListItemValueAbs>
                                      <DataListItemValuePerc>
                                        {formatPercentage(percentage)}
                                      </DataListItemValuePerc>
                                    </DataListItemValue>
                                  </DataListRow>
                                );
                              })}
                            </DataListBody>
                          </DataList>
                        ) : (
                          <div className="py-20 text-center text-sm text-gray-700">
                            You have no links in your post.
                          </div>
                        )}
                      </CardContent>
                    )}

                    {!isLoading && topLinks.length > 1 && (
                      <CardFooter>
                        <div className="flex w-full items-start justify-between gap-3">
                          {/* EXPLORATION: a quiet hint in the secondary text, in
                        place of today's green one with its arrow */}
                          <div className="mt-2 text-md text-muted-foreground">
                            Sent a broken link? You can update it
                          </div>
                          {totalPages > 1 && (
                            <SimplePagination className="pb-0">
                              <SimplePaginationNavigation>
                                <SimplePaginationPreviousButton
                                  disabled={!hasPreviousPage}
                                  onClick={previousPage}
                                />
                                <SimplePaginationNextButton
                                  disabled={!hasNextPage}
                                  onClick={nextPage}
                                />
                              </SimplePaginationNavigation>
                            </SimplePagination>
                          )}
                        </div>
                      </CardFooter>
                    )}
                  </Card>
                </div>
              )}
              {/* 360px: the 320px column plus its 40px left of the hairline */}
              {shouldShowFeedback && (
                <div
                  className={`min-w-0 shrink-0 ${showClicksCard ? 'lg:w-90 lg:pl-10' : 'lg:flex-1'}`}
                >
                  <Feedback feedbackStats={feedbackStats} />
                </div>
              )}
            </div>
          )}
        </div>
      </PostAnalyticsContent>
    </>
  );
};

export default Newsletter;
