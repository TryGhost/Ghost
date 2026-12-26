import PostShareModal from '@/shared/analytics/post-share-modal';
import React, { useEffect, useState } from 'react';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyIndicator,
  Skeleton,
} from '@tryghost/shade/components';
import {
  LucideIcon,
  cn,
  formatDisplayDate,
  formatNumber,
  formatPercentage,
} from '@tryghost/shade/utils';

import { type Post, getPostMetricsToDisplay } from '@tryghost/admin-x-framework';
import { getPostDestination } from '@/analytics/utils/url-helpers';
import { getSiteTimezone } from '@tryghost/admin-x-framework/utils/get-site-timezone';
import { trackEvent, useLocation, useNavigate } from '@tryghost/admin-x-framework';
import { editorReturnState } from '@/editor/api';
import {
  useEmailTrackClicks,
  useEmailTrackOpens,
  useMembersTrackSources,
  useWebAnalyticsEnabled,
} from '@tryghost/admin-x-framework/api/settings';
import { useAnalyticsData } from '@/shared/analytics/use-analytics-data';

// Import the interface from the hook
import { type LatestPostWithStats } from '@/analytics/hooks/use-latest-post-stats';

interface LatestPostProps {
  latestPostStats: LatestPostWithStats | null;
  isLoading: boolean;
}

const getPostStatusText = (latestPostStats: LatestPostWithStats) => {
  if (latestPostStats.email_only) {
    return 'Sent';
  } else if (latestPostStats.email) {
    return 'Published and sent';
  } else {
    return 'Published';
  }
};

const LatestPost: React.FC<LatestPostProps> = ({ latestPostStats, isLoading }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const [isShareOpen, setIsShareOpen] = useState(false);
  const { site, settings } = useAnalyticsData();
  const emailTrackClicksEnabled = useEmailTrackClicks();
  const emailTrackOpensEnabled = useEmailTrackOpens();
  const webAnalytics = useWebAnalyticsEnabled();
  const membersTrackSources = useMembersTrackSources() ?? false;

  // The stats-overview share modal never offers gift links today.
  useEffect(() => {
    if (isShareOpen) {
      trackEvent('Share Modal Opened', { giftLinkShown: false, source: 'stats-overview' });
    }
  }, [isShareOpen]);

  // Get site title from settings or site data
  const siteTitle =
    site.title ||
    String(settings.find((setting) => setting.key === 'title')?.value || 'Ghost Site');

  const siteTimezone = getSiteTimezone(settings);

  // Calculate metrics to show outside of JSX
  const metricsToShow = latestPostStats
    ? getPostMetricsToDisplay(latestPostStats as Post, {
        membersTrackSources,
      })
    : null;

  const metricClassName = 'group mr-2 flex flex-col gap-1.5 hover:cursor-pointer';

  const hasEmailData = Boolean(latestPostStats?.email);
  const postDestination = getPostDestination({
    postId: latestPostStats?.id,
    hasEmailData,
    analytics: { webAnalytics, membersTrackSources },
  });
  const shouldGoToEditor = postDestination.startsWith('/editor/');
  const analyticsLabel = latestPostStats?.email_only ? 'Post analytics' : 'Analytics';
  const destinationLabel = shouldGoToEditor ? 'Edit post' : analyticsLabel;
  const openPostDestination = () =>
    navigate(postDestination, {
      state: shouldGoToEditor
        ? editorReturnState(`${location.pathname}${location.search}`)
        : undefined,
    });

  return (
    <Card className="group/card" data-testid="latest-post">
      <CardHeader className="analytics-phone:p-4">
        <CardTitle className="flex items-baseline justify-between leading-snug font-medium text-muted-foreground">
          Latest post performance
        </CardTitle>
        <CardDescription className="hidden">How your last post did</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-6 px-0 lg:flex-row xl:grid xl:grid-cols-3 analytics-phone:gap-4 analytics-phone:pb-4">
        {isLoading && (
          <>
            <div className="flex w-full items-center gap-6 px-6 xl:col-span-2 analytics-phone:gap-4 analytics-phone:px-4">
              <div className="w-full max-w-[232px] grow">
                <Skeleton className="aspect-[16/10] rounded-md" />
              </div>
              <div className="w-full grow">
                <Skeleton className="w-full max-w-[420px]" />
                <Skeleton className="w-1/2" />
              </div>
            </div>
            <div className="flex flex-col items-stretch gap-2 px-6 analytics-phone:px-4">
              <div className="grid grid-cols-2 gap-5">
                <div>
                  <Skeleton className="w-3/4" />
                  <Skeleton className="h-10 w-1/3" />
                </div>
                <div>
                  <Skeleton className="w-3/4" />
                  <Skeleton className="h-10 w-1/3" />
                </div>
                <div>
                  <Skeleton className="w-3/4" />
                  <Skeleton className="h-10 w-1/3" />
                </div>
                <div>
                  <Skeleton className="w-3/4" />
                  <Skeleton className="h-10 w-1/3" />
                </div>
              </div>
            </div>
          </>
        )}
        {!isLoading && latestPostStats && metricsToShow ? (
          <>
            <div className="flex flex-col gap-6 px-6 transition-all md:flex-row md:items-start xl:col-span-2 analytics-phone:gap-4 analytics-phone:px-4">
              {latestPostStats.feature_image && (
                <div
                  className="aspect-[16/10] w-full min-w-[100px] rounded-sm bg-cover bg-center sm:max-w-[170px] lg:max-w-[170px] xl:max-w-[232px]"
                  style={{
                    backgroundImage: `url(${latestPostStats.feature_image})`,
                  }}
                ></div>
              )}
              <div className="flex grow flex-col items-start justify-center self-stretch analytics-phone:grid analytics-phone:grid-cols-[minmax(0,1fr)_auto] analytics-phone:justify-normal analytics-phone:gap-x-2">
                <div
                  className="text-md leading-tighter font-semibold tracking-tight wrap-anywhere hover:cursor-pointer hover:opacity-75"
                  onClick={() => {
                    if (!isLoading && latestPostStats) {
                      openPostDestination();
                    }
                  }}
                >
                  {latestPostStats.title}
                </div>
                <div className="mt-1 text-muted-foreground analytics-phone:col-start-1">
                  {latestPostStats.authors && latestPostStats.authors.length > 0 && (
                    <div>
                      By {latestPostStats.authors.map((author) => author.name).join(', ')} &ndash;{' '}
                      {formatDisplayDate(latestPostStats.published_at, siteTimezone)}
                    </div>
                  )}
                  <div className="mt-0.5">{getPostStatusText(latestPostStats)}</div>
                </div>
                <div className="mt-6 flex items-center gap-2 analytics-phone:col-start-2 analytics-phone:row-span-2 analytics-phone:row-start-1 analytics-phone:mt-0 analytics-phone:flex-row-reverse analytics-phone:[reading-flow:flex-visual]">
                  {!latestPostStats.email_only && (
                    <PostShareModal
                      author={
                        latestPostStats.authors?.map((author) => author.name).join(', ') || ''
                      }
                      description=""
                      faviconURL={site.icon || ''}
                      featureImageURL={latestPostStats.feature_image || ''}
                      open={isShareOpen}
                      postExcerpt={latestPostStats.excerpt || ''}
                      postTitle={latestPostStats.title}
                      postURL={latestPostStats.url || ''}
                      siteTitle={siteTitle}
                      onClose={() => setIsShareOpen(false)}
                      onOpenChange={setIsShareOpen}
                    >
                      <Button
                        className="analytics-phone:size-(--control-height) analytics-phone:p-0"
                        onClick={() => setIsShareOpen(true)}
                      >
                        <LucideIcon.Share />{' '}
                        <span className="analytics-phone:sr-only">Share post</span>
                      </Button>
                    </PostShareModal>
                  )}
                  <Button
                    aria-label={destinationLabel}
                    className={cn(
                      latestPostStats.email_only && 'w-full',
                      'analytics-phone:size-(--control-height) analytics-phone:p-0',
                    )}
                    variant="outline"
                    onClick={() => {
                      openPostDestination();
                    }}
                  >
                    {shouldGoToEditor ? <LucideIcon.Pen /> : <LucideIcon.ChartNoAxesColumn />}
                    <span className="hidden md:visible! md:block!">{destinationLabel}</span>
                  </Button>
                </div>
              </div>
            </div>

            <div className="flex w-full flex-col items-stretch gap-2 px-6 lg:-ml-4 lg:pr-6 lg:pl-0 xl:h-full xl:max-w-none analytics-phone:px-4">
              <div className="grid grid-cols-2 gap-6 lg:border-l lg:pl-10 xl:h-full analytics-phone:gap-4 analytics-phone:has-[>:nth-child(3):last-child]:grid-cols-3">
                {/* Web metrics - only for published posts */}
                {metricsToShow.showWebMetrics && webAnalytics && (
                  <div
                    className={metricClassName}
                    data-testid="latest-post-visitors"
                    onClick={() => {
                      navigate(`/posts/analytics/${latestPostStats.id}/web`);
                    }}
                  >
                    <div className="flex items-center gap-1.5 font-medium text-muted-foreground transition-all group-hover:text-foreground">
                      <LucideIcon.Globe size={16} strokeWidth={1.25} />
                      <span className="hidden md:visible! md:block!">Visitors</span>
                    </div>
                    <span className="text-[2.2rem] leading-none font-semibold tracking-tighter">
                      {formatNumber(latestPostStats.visitors)}
                    </span>
                  </div>
                )}

                {/* Member growth - show if available and member tracking is enabled */}
                {metricsToShow.showMemberGrowth && (
                  <div
                    className={cn(
                      metricClassName,

                      // Member metric is moved to the 2nd row in the grid if the post is email only or if web analytics is turned off, otherwise leave as is
                      metricsToShow.showEmailMetrics &&
                        (!metricsToShow.showWebMetrics || !webAnalytics) &&
                        'col-[1/2] row-[2/3] analytics-phone:order-last analytics-phone:col-auto analytics-phone:row-auto',
                    )}
                    data-testid="latest-post-members"
                    onClick={() => {
                      navigate(`/posts/analytics/${latestPostStats.id}/growth`);
                    }}
                  >
                    <div className="flex items-center gap-1.5 font-medium text-muted-foreground transition-all group-hover:text-foreground">
                      <LucideIcon.UserPlus size={16} strokeWidth={1.25} />
                      <span className="hidden md:visible! md:block!">Members</span>
                    </div>
                    <span className="text-[2.2rem] leading-none font-semibold tracking-tighter">
                      {latestPostStats.member_delta ? (
                        <>+{formatNumber(latestPostStats.member_delta)}</>
                      ) : (
                        0
                      )}
                    </span>
                  </div>
                )}

                {/* Email metrics - show for email posts */}
                {metricsToShow.showEmailMetrics && latestPostStats.email && (
                  <>
                    {emailTrackOpensEnabled && (
                      <div
                        className={metricClassName}
                        onClick={() => {
                          navigate(`/posts/analytics/${latestPostStats.id}/newsletter`);
                        }}
                      >
                        <div className="flex items-center gap-1.5 font-medium text-muted-foreground transition-all group-hover:text-foreground">
                          <LucideIcon.MailOpen size={16} strokeWidth={1.25} />
                          <span className="hidden whitespace-nowrap md:visible! md:block!">
                            Opens
                          </span>
                        </div>
                        <span className="text-[2.2rem] leading-none font-semibold tracking-tighter">
                          {latestPostStats.email.email_count
                            ? formatPercentage(
                                (latestPostStats.email.opened_count || 0) /
                                  latestPostStats.email.email_count,
                              )
                            : '0%'}
                        </span>
                      </div>
                    )}
                    {emailTrackClicksEnabled && (
                      <div
                        className={metricClassName}
                        onClick={() => {
                          navigate(`/posts/analytics/${latestPostStats.id}/newsletter`);
                        }}
                      >
                        <div className="flex items-center gap-1.5 font-medium text-muted-foreground transition-all group-hover:text-foreground">
                          <LucideIcon.MousePointerClick size={16} strokeWidth={1.25} />
                          <span className="hidden whitespace-nowrap md:visible! md:block!">
                            Clicks
                          </span>
                        </div>
                        <span className="text-[2.2rem] leading-none font-semibold tracking-tighter">
                          {latestPostStats.email.email_count && latestPostStats.count?.clicks
                            ? formatPercentage(
                                (latestPostStats.count.clicks || 0) /
                                  latestPostStats.email.email_count,
                              )
                            : '0%'}
                        </span>
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          </>
        ) : (
          !isLoading && (
            <EmptyIndicator
              actions={
                <Button
                  variant="secondary"
                  onClick={() => {
                    navigate('/editor/post');
                  }}
                >
                  New post
                </Button>
              }
              className="w-full pb-10 xl:col-span-3 analytics-phone:px-4 analytics-phone:pb-4"
              description={`Once it's live, you can track performance here`}
              title="Publish your first post"
            >
              <LucideIcon.FileText strokeWidth={1.5} />
            </EmptyIndicator>
          )
        )}
      </CardContent>
    </Card>
  );
};

export default LatestPost;
