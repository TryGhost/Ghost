import { useFeatureFlag } from '@tryghost/admin-x-framework/hooks';
import FeatureImagePlaceholder from '@/shared/feature-image-placeholder';
import React from 'react';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyIndicator,
  SkeletonTable,
  ListItem,
  RowPrimaryAction,
} from '@tryghost/shade/components';
import {
  LucideIcon,
  cn,
  abbreviateNumber,
  formatDisplayDate,
  formatNumber,
} from '@tryghost/shade/utils';
import { type TopPostViewsStats } from '@tryghost/admin-x-framework/api/stats';
import { getPeriodText } from '@/shared/analytics/chart-helpers';
import { getPostDestination } from '@/analytics/utils/url-helpers';
import { getPostStatusText } from '@tryghost/admin-x-framework/utils/post-utils';
import { getSiteTimezone } from '@tryghost/admin-x-framework/utils/get-site-timezone';
import { Link, useLocation, useNavigate } from '@tryghost/admin-x-framework';
import { editorReturnState } from '@/editor/api';
import {
  useEmailTrackClicks,
  useEmailTrackOpens,
  useMembersTrackSources,
  usePaidMembersEnabled,
  useWebAnalyticsEnabled,
} from '@tryghost/admin-x-framework/api/settings';
import { useAnalytics } from '@/analytics/providers/analytics-context';
import { useAnalyticsData } from '@/shared/analytics/use-analytics-data';

interface PostlistTooptipProps {
  title?: string;
  metrics?: Array<{
    icon?: React.ReactNode;
    label: string;
    metric: React.ReactNode;
  }>;
}

const PostListTooltip: React.FC<PostlistTooptipProps> = ({ metrics, title }) => {
  return (
    <>
      {/* Right-aligned, not centred: the metrics stack flush to the row's right edge
          below md, so a centred tooltip overhangs the page and makes it scroll
          sideways while staying invisible at opacity-0. */}
      <div className="pointer-events-none absolute right-0 bottom-[calc(100%+2px)] z-50 min-w-[160px] rounded-md bg-background p-3 text-sm opacity-0 shadow-md transition-all group-hover/tooltip:bottom-[calc(100%+12px)] group-hover/tooltip:opacity-100">
        <div className="mb-1.5 border-b pr-10 pb-1.5 font-medium whitespace-nowrap text-muted-foreground">
          {title}
        </div>
        <div className="flex flex-col gap-1.5">
          {metrics?.map((metric) => (
            <div key={metric.label} className="flex items-center justify-between gap-5">
              <div className="flex items-center gap-1.5 whitespace-nowrap">
                {metric.icon}
                {metric.label}
              </div>
              <span className="font-mono">{metric.metric}</span>
            </div>
          ))}
        </div>
      </div>
    </>
  );
};

interface TopPostsData {
  stats?: TopPostViewsStats[];
}

interface TopPostsProps {
  topPostsData: TopPostsData | undefined;
  isLoading: boolean;
}

const TopPosts: React.FC<TopPostsProps> = ({ topPostsData, isLoading }) => {
  const mobile = useFeatureFlag('admin7Mobile');
  const navigate = useNavigate();
  const location = useLocation();
  const { range } = useAnalytics();
  const { settings } = useAnalyticsData();
  const paidMembersEnabled = usePaidMembersEnabled();

  const siteTimezone = getSiteTimezone(settings);

  // Show open rate if newsletters are enabled and email tracking is enabled
  const showWebAnalytics = useWebAnalyticsEnabled();
  const membersTrackSources = useMembersTrackSources() ?? false;
  const showClickTracking = useEmailTrackClicks() ?? false;
  const showOpenTracking = useEmailTrackOpens() ?? false;

  const metricClass = cn(
    'flex items-center justify-end gap-1 rounded-md px-2 py-1 font-mono text-gray-800 group-hover:text-foreground hover:bg-muted-foreground/10',
    mobile && 'max-sm:pr-0 max-sm:hover:bg-transparent',
  );

  return (
    <Card className="group/card w-full lg:col-span-2" data-testid="top-posts-card">
      <CardHeader className={mobile ? 'max-sm:p-4' : undefined}>
        <CardTitle className="flex items-baseline justify-between leading-snug  font-medium text-muted-foreground">
          Top posts {getPeriodText(range)}
        </CardTitle>
        <CardDescription className="hidden">Most viewed posts in this period</CardDescription>
      </CardHeader>
      <CardContent className={mobile ? 'max-sm:px-4 max-sm:pb-4' : undefined}>
        {isLoading ? (
          <SkeletonTable className="mt-6" />
        ) : (
          <>
            {topPostsData?.stats?.map((post: TopPostViewsStats) => {
              const row = (
                <div
                  className={cn(
                    'group flex w-full items-start justify-between gap-5 border-t border-border/50 py-4 first:border-border md:items-center',
                    mobile &&
                      'max-sm:gap-3 max-sm:first:border-t-0 max-sm:first:pt-2 max-sm:last:pb-0',
                  )}
                >
                  <RowPrimaryAction asChild>
                    <div
                      className="z-10 flex min-w-[160px] grow items-start gap-4 md:items-center lg:min-w-[320px]"
                      onClick={() => {
                        const destination = getPostDestination({
                          postId: post.post_id,
                          hasEmailData: post.sent_count !== null,
                          analytics: {
                            webAnalytics: showWebAnalytics,
                            membersTrackSources,
                          },
                        });
                        const opensEditor = destination.startsWith('/editor/');
                        navigate(destination, {
                          state: opensEditor
                            ? editorReturnState(`${location.pathname}${location.search}`)
                            : undefined,
                        });
                      }}
                    >
                      {post.feature_image ? (
                        <div
                          className="hidden aspect-[16/10] w-[80px] shrink-0 rounded-sm bg-cover bg-center sm:visible! sm:block! lg:w-[100px]"
                          style={{
                            backgroundImage: `url(${post.feature_image})`,
                          }}
                        ></div>
                      ) : (
                        <FeatureImagePlaceholder className="hidden aspect-[16/10] w-[80px] shrink-0 sm:visible! sm:flex! lg:w-[100px]" />
                      )}
                      <div className="flex flex-col gap-0.5">
                        {/* wrap-anywhere, not break-words: a title can be one unbroken
                          word wider than the column, and only `anywhere` also shrinks
                          the intrinsic width the layout reserves for it. */}
                        <span className="line-clamp-2 text-md font-semibold wrap-anywhere">
                          {post.title}
                        </span>
                        <span className="text text-muted-foreground">
                          By {post.authors} &ndash;{' '}
                          {formatDisplayDate(post.published_at, siteTimezone)}
                        </span>
                        <span className="text text-muted-foreground">
                          {getPostStatusText(post)}
                        </span>
                      </div>
                    </div>
                  </RowPrimaryAction>
                  <div className="flex flex-col items-end justify-center gap-0.5 text-sm md:flex-row md:items-center md:justify-end md:gap-3">
                    {showWebAnalytics && (
                      <Link
                        aria-describedby={`top-post-${post.post_id}-web-value`}
                        aria-label="Web traffic"
                        className={cn(
                          'group/tooltip relative z-10 flex w-[66px] rounded-sm focus-visible:ring-1 focus-visible:ring-focus-ring lg:w-[92px]',
                          mobile && 'max-sm:justify-end',
                        )}
                        data-testid="statistics-visitors"
                        to={`/posts/analytics/${post.post_id}/web`}
                      >
                        <PostListTooltip
                          metrics={[
                            {
                              icon: (
                                <LucideIcon.Globe
                                  className="shrink-0 text-muted-foreground"
                                  size={16}
                                  strokeWidth={1.5}
                                />
                              ),
                              label: 'Unique visitors',
                              metric: formatNumber(post.views),
                            },
                          ]}
                          title="Web traffic"
                        />
                        <div className={metricClass} id={`top-post-${post.post_id}-web-value`}>
                          <LucideIcon.Globe
                            className="text-muted-foreground group-hover:text-foreground"
                            size={16}
                            strokeWidth={1.5}
                          />
                          {abbreviateNumber(post.views)}
                        </div>
                      </Link>
                    )}
                    {post.sent_count !== null && (
                      <Link
                        aria-describedby={`top-post-${post.post_id}-newsletter-value`}
                        aria-label="Newsletter performance"
                        className={cn(
                          'group/tooltip relative z-10 flex w-[66px] rounded-sm focus-visible:ring-1 focus-visible:ring-focus-ring lg:w-[92px]',
                          mobile && 'max-sm:justify-end',
                        )}
                        to={`/posts/analytics/${post.post_id}/newsletter`}
                      >
                        <PostListTooltip
                          metrics={[
                            // Always show sent
                            {
                              icon: (
                                <LucideIcon.Send
                                  className="shrink-0 text-muted-foreground"
                                  size={16}
                                  strokeWidth={1.5}
                                />
                              ),
                              label: 'Sent',
                              metric: formatNumber(post.sent_count || 0),
                            },
                            // Only show opens if open tracking is enabled
                            ...(showOpenTracking
                              ? [
                                  {
                                    icon: (
                                      <LucideIcon.MailOpen
                                        className="shrink-0 text-muted-foreground"
                                        size={16}
                                        strokeWidth={1.5}
                                      />
                                    ),
                                    label: 'Opens',
                                    metric: formatNumber(post.opened_count || 0),
                                  },
                                ]
                              : []),
                            // Only show clicks if click tracking is enabled
                            ...(showClickTracking
                              ? [
                                  {
                                    icon: (
                                      <LucideIcon.MousePointer
                                        className="shrink-0 text-muted-foreground"
                                        size={16}
                                        strokeWidth={1.5}
                                      />
                                    ),
                                    label: 'Clicks',
                                    metric: formatNumber(post.clicked_count || 0),
                                  },
                                ]
                              : []),
                          ]}
                          title="Newsletter performance"
                        />
                        <div
                          className={metricClass}
                          id={`top-post-${post.post_id}-newsletter-value`}
                        >
                          {(() => {
                            // If clicks and opens are enabled, show open rate %
                            // If clicks are disabled but opens enabled, show open rate %
                            if (showOpenTracking) {
                              return (
                                <>
                                  <LucideIcon.MailOpen
                                    className="text-muted-foreground group-hover:text-foreground"
                                    size={16}
                                    strokeWidth={1.5}
                                  />
                                  {post.open_rate ? `${Math.round(post.open_rate)}%` : '0%'}
                                </>
                              );
                            } else if (showClickTracking) {
                              // If open rate is disabled but clicks enabled, show click rate %
                              return (
                                <>
                                  <LucideIcon.MousePointer
                                    className="text-muted-foreground group-hover:text-foreground"
                                    size={16}
                                    strokeWidth={1.5}
                                  />
                                  {post.click_rate ? `${Math.round(post.click_rate)}%` : '0%'}
                                </>
                              );
                            } else {
                              // If both are disabled, show sent count
                              return (
                                <>
                                  <LucideIcon.Send
                                    className="text-muted-foreground group-hover:text-foreground"
                                    size={16}
                                    strokeWidth={1.5}
                                  />
                                  {abbreviateNumber(post.sent_count || 0)}
                                </>
                              );
                            }
                          })()}
                        </div>
                      </Link>
                    )}
                    {membersTrackSources && (
                      <Link
                        aria-describedby={`top-post-${post.post_id}-growth-value`}
                        aria-label="New members"
                        className={cn(
                          'group/tooltip relative z-10 flex w-[66px] rounded-sm focus-visible:ring-1 focus-visible:ring-focus-ring lg:w-[92px]',
                          mobile && 'max-sm:justify-end',
                        )}
                        data-testid="statistics-members"
                        to={`/posts/analytics/${post.post_id}/growth`}
                      >
                        <PostListTooltip
                          metrics={[
                            {
                              icon: (
                                <LucideIcon.User
                                  className="shrink-0 text-muted-foreground"
                                  size={16}
                                  strokeWidth={1.5}
                                />
                              ),
                              label: 'Free',
                              metric:
                                post.free_members > 0 ? `+${formatNumber(post.free_members)}` : '0',
                            },
                            // Only show paid members if paid members are enabled
                            ...(paidMembersEnabled
                              ? [
                                  {
                                    icon: (
                                      <LucideIcon.CreditCard
                                        className="shrink-0 text-muted-foreground"
                                        size={16}
                                        strokeWidth={1.5}
                                      />
                                    ),
                                    label: 'Paid',
                                    metric:
                                      post.paid_members > 0
                                        ? `+${formatNumber(post.paid_members)}`
                                        : '0',
                                  },
                                ]
                              : []),
                          ]}
                          title="New members"
                        />
                        <div className={metricClass} id={`top-post-${post.post_id}-growth-value`}>
                          <LucideIcon.UserPlus
                            className="text-muted-foreground group-hover:text-foreground"
                            size={16}
                            strokeWidth={1.5}
                          />
                          {post.members > 0 ? `+${formatNumber(post.members)}` : '0'}
                        </div>
                      </Link>
                    )}
                  </div>
                </div>
              );
              return (
                <ListItem key={post.post_id} asChild>
                  {row}
                </ListItem>
              );
            })}
            {(!topPostsData?.stats || topPostsData.stats.length === 0) && (
              <EmptyIndicator className="w-full pb-10" title={`No posts ${getPeriodText(range)}`}>
                <LucideIcon.FileText strokeWidth={1.5} />
              </EmptyIndicator>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
};

export default TopPosts;
