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

import { Grid, Inline, Stack } from '@tryghost/shade/primitives';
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

import { type LatestPostWithStats } from '@/analytics/hooks/use-latest-post-stats';

type LatestPostProps = {
  admin7Design: boolean;
  latestPostStats: LatestPostWithStats | null;
  isLoading: boolean;
};

type LatestMetric = {
  label: string;
  value: string;
  Icon: typeof LucideIcon.Globe;
  tab: 'web' | 'growth' | 'newsletter';
  testId?: string;
  className?: string;
};

const getPostStatusText = (latestPostStats: LatestPostWithStats) => {
  if (latestPostStats.email_only) {
    return 'Sent';
  } else if (latestPostStats.email) {
    return 'Published and sent';
  } else {
    return 'Published';
  }
};

const LatestPost: React.FC<LatestPostProps> = ({ admin7Design, latestPostStats, isLoading }) => {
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

  const authors = latestPostStats?.authors?.map((author) => author.name).join(', ') || '';
  const compactButton = admin7Design
    ? undefined
    : 'analytics-phone:size-(--control-height) analytics-phone:p-0';
  const actions = latestPostStats && (
    <Inline
      className={
        admin7Design
          ? 'mt-auto @max-[245px]/latest:[&_svg]:hidden'
          : 'mt-6 analytics-phone:col-start-2 analytics-phone:row-span-2 analytics-phone:row-start-1 analytics-phone:mt-0 analytics-phone:flex-row-reverse analytics-phone:[reading-flow:flex-visual]'
      }
      gap="sm"
      wrap={admin7Design}
    >
      {!latestPostStats.email_only && (
        <PostShareModal
          author={authors}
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
          <Button className={compactButton} onClick={() => setIsShareOpen(true)}>
            <LucideIcon.Share />{' '}
            <span className={admin7Design ? undefined : 'analytics-phone:sr-only'}>Share post</span>
          </Button>
        </PostShareModal>
      )}
      <Button
        aria-label={destinationLabel}
        className={cn(
          admin7Design && !shouldGoToEditor && 'bg-surface-elevated',
          !admin7Design && latestPostStats.email_only && 'w-full',
          compactButton,
        )}
        variant="outline"
        onClick={openPostDestination}
      >
        {shouldGoToEditor ? <LucideIcon.Pen /> : <LucideIcon.ChartNoAxesColumn />}
        <span className={admin7Design ? undefined : 'hidden md:visible! md:block!'}>
          {destinationLabel}
        </span>
      </Button>
    </Inline>
  );
  const empty = (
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
      className={
        admin7Design
          ? 'grow py-6'
          : 'w-full pb-10 xl:col-span-3 analytics-phone:px-4 analytics-phone:pb-4'
      }
      description={`Once it's live, you can track performance here`}
      title="Publish your first post"
    >
      <LucideIcon.FileText strokeWidth={1.5} />
    </EmptyIndicator>
  );

  const metrics: LatestMetric[] = [];
  if (latestPostStats) {
    const { showWebMetrics, showMemberGrowth, showEmailMetrics } = getPostMetricsToDisplay(
      latestPostStats as Post,
      { membersTrackSources },
    );
    const { email, count, visitors, member_delta: memberDelta } = latestPostStats;
    if (showWebMetrics && webAnalytics) {
      metrics.push({
        label: 'Visitors',
        value: formatNumber(visitors),
        tab: 'web',
        Icon: LucideIcon.Globe,
        testId: 'latest-post-visitors',
      });
    }
    if (showMemberGrowth) {
      metrics.push({
        label: 'Members',
        value: memberDelta ? `+${formatNumber(memberDelta)}` : '0',
        tab: 'growth',
        Icon: LucideIcon.UserPlus,
        testId: 'latest-post-members',
        // The original grid keeps the member count on row two when only email is tracked.
        className:
          showEmailMetrics && (!showWebMetrics || !webAnalytics)
            ? 'col-[1/2] row-[2/3] analytics-phone:order-last analytics-phone:col-auto analytics-phone:row-auto'
            : undefined,
      });
    }
    if (showEmailMetrics && email) {
      if (emailTrackOpensEnabled) {
        metrics.push({
          label: 'Opens',
          tab: 'newsletter',
          Icon: LucideIcon.MailOpen,
          value: email.email_count
            ? formatPercentage((email.opened_count || 0) / email.email_count)
            : '0%',
        });
      }
      if (emailTrackClicksEnabled) {
        metrics.push({
          label: 'Clicks',
          tab: 'newsletter',
          Icon: LucideIcon.MousePointerClick,
          value:
            email.email_count && count?.clicks
              ? formatPercentage(count.clicks / email.email_count)
              : '0%',
        });
      }
    }
  }

  if (admin7Design) {
    return (
      <Stack
        className={cn(
          '@container/latest min-w-0 rounded-sm bg-muted p-5 @[1080px]/stats:p-6',
          latestPostStats && !latestPostStats.feature_image && 'self-start',
        )}
        data-testid="latest-post"
        gap="lg"
      >
        {isLoading ? (
          <Stack gap="lg">
            <Skeleton className="aspect-video h-auto max-h-52 w-full bg-background" />
            <Skeleton className="h-6 w-3/4 bg-background" />
            <Skeleton className="h-4 w-1/2 bg-background" />
          </Stack>
        ) : latestPostStats ? (
          <Grid
            className={cn(
              'grow',
              latestPostStats.feature_image && '@[480px]/latest:grid-cols-[40%_minmax(0,1fr)]',
            )}
            gap="lg"
          >
            {latestPostStats.feature_image && (
              <img
                alt=""
                className="aspect-video max-h-56 w-full rounded-[2px] object-cover @[480px]/latest:h-full"
                src={latestPostStats.feature_image}
              />
            )}
            <Stack className="min-w-0" gap="lg">
              <Stack gap="xs">
                <h2 className="mb-1 text-[11px] leading-4 font-medium tracking-wide text-muted-foreground uppercase">
                  Latest post
                </h2>
                <button
                  className="cursor-pointer text-left text-[19px] leading-[1.3] font-medium tracking-[-0.025em] text-pretty wrap-anywhere transition-opacity hover:opacity-75 focus-visible:ring-1 focus-visible:ring-focus-ring @[1080px]/stats:text-[20px]"
                  type="button"
                  onClick={openPostDestination}
                >
                  {latestPostStats.title}
                </button>
                <p className="text-base leading-snug text-pretty wrap-anywhere text-foreground/60 italic">
                  {authors && (
                    <>
                      By <span className="text-foreground/85">{authors}</span> &ndash;{' '}
                    </>
                  )}
                  {formatDisplayDate(latestPostStats.published_at, siteTimezone)}
                </p>
              </Stack>
              {metrics.length > 0 && (
                <Inline className="border-t border-border pt-4" gap="sm" wrap>
                  {metrics.map(({ label, value, tab, testId }) => (
                    <button
                      key={label}
                      className="group min-w-0 grow cursor-pointer text-left focus-visible:ring-1 focus-visible:ring-focus-ring"
                      data-testid={testId}
                      type="button"
                      onClick={() => navigate(`/posts/analytics/${latestPostStats.id}/${tab}`)}
                    >
                      <span className="block text-[12px] leading-4 text-muted-foreground transition-colors group-hover:text-foreground">
                        {label}
                      </span>
                      <span className="mt-1 block text-[18px] leading-tight font-medium tracking-tight tabular-nums">
                        {value}
                      </span>
                    </button>
                  ))}
                </Inline>
              )}
              {actions}
            </Stack>
          </Grid>
        ) : (
          empty
        )}
      </Stack>
    );
  }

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
        {!isLoading && latestPostStats ? (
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
                      By {authors} &ndash;{' '}
                      {formatDisplayDate(latestPostStats.published_at, siteTimezone)}
                    </div>
                  )}
                  <div className="mt-0.5">{getPostStatusText(latestPostStats)}</div>
                </div>
                {actions}
              </div>
            </div>

            <div className="flex w-full flex-col items-stretch gap-2 px-6 lg:-ml-4 lg:pr-6 lg:pl-0 xl:h-full xl:max-w-none analytics-phone:px-4">
              <div className="grid grid-cols-2 gap-6 lg:border-l lg:pl-10 xl:h-full analytics-phone:gap-4 analytics-phone:has-[>:nth-child(3):last-child]:grid-cols-3">
                {metrics.map(({ label, value, tab, Icon, className, testId }) => (
                  <div
                    key={label}
                    className={cn(
                      'group mr-2 flex flex-col gap-1.5 hover:cursor-pointer',
                      className,
                    )}
                    data-testid={testId}
                    onClick={() => navigate(`/posts/analytics/${latestPostStats.id}/${tab}`)}
                  >
                    <div className="flex items-center gap-1.5 font-medium text-muted-foreground transition-all group-hover:text-foreground">
                      <Icon size={16} strokeWidth={1.25} />
                      <span className="hidden whitespace-nowrap md:visible! md:block!">
                        {label}
                      </span>
                    </div>
                    <span className="text-[2.2rem] leading-none font-semibold tracking-tighter">
                      {value}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </>
        ) : (
          !isLoading && empty
        )}
      </CardContent>
    </Card>
  );
};

export default LatestPost;
