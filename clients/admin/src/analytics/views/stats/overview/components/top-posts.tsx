import { useFeatureFlag } from '@tryghost/admin-x-framework/hooks';
import FeatureImagePlaceholder from '@/shared/feature-image-placeholder';
import { POST_METRIC_ICONS, PostMetricTooltip, type PostMetricTooltipRow } from '@/posts/api';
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
  Table,
  TableRow,
  TableRowAction,
  TableHeader,
  TableHead,
  TableBody,
  TableCell,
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

const imageClass = 'w-[84px] @max-[500px]/ranked:hidden';

type TopPostsProps = {
  topPostsData: { stats?: TopPostViewsStats[] } | undefined;
  isLoading: boolean;
  admin7Design: boolean;
};

type MetricProps = {
  postId: string;
  section: 'web' | 'newsletter' | 'growth';
  title: string;
  label: string;
  value: string;
  icon: typeof LucideIcon.Globe;
  rows: PostMetricTooltipRow[];
  testId?: string;
  admin7Design: boolean;
  mobile: boolean;
};

const legacyMetricIcons = {
  ...POST_METRIC_ICONS,
  clicks: LucideIcon.MousePointer,
  paid: LucideIcon.CreditCard,
};

function LegacyMetricTooltip({
  rows,
  title,
  section,
}: Pick<MetricProps, 'rows' | 'title' | 'section'>) {
  return (
    /* Right-aligned, not centred: the metrics stack flush to the row's right edge
          below md, so a centred tooltip overhangs the page and makes it scroll
          sideways while staying invisible at opacity-0. */
    <div className="pointer-events-none absolute right-0 bottom-[calc(100%+2px)] z-50 min-w-[160px] rounded-md bg-background p-3 text-sm opacity-0 shadow-md transition-all group-hover/tooltip:bottom-[calc(100%+12px)] group-hover/tooltip:opacity-100">
      <div className="mb-1.5 border-b pr-10 pb-1.5 font-medium whitespace-nowrap text-muted-foreground">
        {title}
      </div>
      <div className="flex flex-col gap-1.5">
        {rows.map((row) => {
          const Icon = legacyMetricIcons[row.icon];
          return (
            <div key={row.label} className="flex items-center justify-between gap-5">
              <div className="flex items-center gap-1.5 whitespace-nowrap">
                <Icon className="shrink-0 text-muted-foreground" size={16} strokeWidth={1.5} />
                {row.label}
              </div>
              <span className="font-mono">
                {section === 'growth' && row.value > 0 && '+'}
                {formatNumber(row.value)}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function Metric({
  postId,
  section,
  title,
  label,
  value,
  icon: Icon,
  rows,
  testId,
  admin7Design,
  mobile,
}: MetricProps) {
  const valueId = `top-post-${postId}-${section}-value`;
  const linkProps = {
    'aria-describedby': valueId,
    'aria-label': title,
    'data-testid': testId,
    to: `/posts/analytics/${postId}/${section}`,
  };

  if (admin7Design) {
    return (
      <PostMetricTooltip rows={rows} title={title} editorial>
        <Link
          {...linkProps}
          className="inline-block py-2 text-foreground tabular-nums underline-offset-4 hover:underline focus-visible:ring-1 focus-visible:ring-focus-ring"
        >
          <span id={valueId}>
            <span className="text-sm text-muted-foreground @[400px]/ranked:sr-only">{label} </span>
            {value}
          </span>
        </Link>
      </PostMetricTooltip>
    );
  }

  return (
    <Link
      {...linkProps}
      className={cn(
        'group/tooltip relative z-10 flex w-[66px] rounded-sm focus-visible:ring-1 focus-visible:ring-focus-ring lg:w-[92px]',
        mobile && 'max-sm:justify-end',
      )}
    >
      <LegacyMetricTooltip rows={rows} section={section} title={title} />
      <div
        className={cn(
          'flex items-center justify-end gap-1 rounded-md px-2 py-1 font-mono text-gray-800 group-hover:text-foreground hover:bg-muted-foreground/10',
          mobile && 'max-sm:pr-0 max-sm:hover:bg-transparent',
        )}
        id={valueId}
      >
        <Icon
          className="text-muted-foreground group-hover:text-foreground"
          size={16}
          strokeWidth={1.5}
        />
        {value}
      </div>
    </Link>
  );
}

function TopPosts({ topPostsData, isLoading, admin7Design }: TopPostsProps) {
  const mobile = useFeatureFlag('admin7Mobile');
  const navigate = useNavigate();
  const location = useLocation();
  const { range } = useAnalytics();
  const { settings } = useAnalyticsData();
  const paidMembersEnabled = usePaidMembersEnabled();
  const siteTimezone = getSiteTimezone(settings);
  const showWebAnalytics = useWebAnalyticsEnabled();
  const membersTrackSources = useMembersTrackSources() ?? false;
  const showClickTracking = useEmailTrackClicks() ?? false;
  const showOpenTracking = useEmailTrackOpens() ?? false;

  const posts = topPostsData?.stats ?? [];
  const showThumbnails = posts.some((post) => post.feature_image);
  const metricClass = cn(
    'px-1 text-right',
    showThumbnails && '@[400px]/ranked:@max-[500px]/ranked:[&:nth-last-child(2)]:shade-row-end',
  );
  const headClass = cn(metricClass, 'w-[76px] @[600px]/ranked:w-[92px]');
  const cellClass = cn(metricClass, '@max-[400px]/ranked:p-0 @max-[400px]/ranked:empty:hidden');
  const showNewsletter = posts.some((post) => post.sent_count !== null);
  const newsletterLabel = showOpenTracking ? 'Opens' : showClickTracking ? 'Clicks' : 'Sent';
  const period = getPeriodText(range);

  function renderRow(post: TopPostViewsStats) {
    const openPost = () => {
      const destination = getPostDestination({
        postId: post.post_id,
        hasEmailData: post.sent_count !== null,
        analytics: { webAnalytics: showWebAnalytics, membersTrackSources },
      });
      navigate(destination, {
        state: destination.startsWith('/editor/')
          ? editorReturnState(`${location.pathname}${location.search}`)
          : undefined,
      });
    };

    const metricProps = { postId: post.post_id, admin7Design, mobile };
    const visitors = showWebAnalytics && (
      <Metric
        {...metricProps}
        icon={LucideIcon.Globe}
        label="Visitors"
        rows={[{ icon: 'visitors', label: 'Unique visitors', value: post.views }]}
        section="web"
        testId="statistics-visitors"
        title="Web traffic"
        value={abbreviateNumber(post.views)}
      />
    );
    const newsletter = post.sent_count !== null && (
      <Metric
        {...metricProps}
        icon={
          showOpenTracking
            ? LucideIcon.MailOpen
            : showClickTracking
              ? LucideIcon.MousePointer
              : LucideIcon.Send
        }
        label={newsletterLabel}
        rows={[
          { label: 'Sent', value: post.sent_count, icon: 'sent' },
          ...(showOpenTracking
            ? [{ label: 'Opens', value: post.opened_count ?? 0, icon: 'opens' as const }]
            : []),
          ...(showClickTracking
            ? [{ label: 'Clicks', value: post.clicked_count ?? 0, icon: 'clicks' as const }]
            : []),
        ]}
        section="newsletter"
        title="Newsletter performance"
        value={
          showOpenTracking
            ? `${Math.round(post.open_rate ?? 0)}%`
            : showClickTracking
              ? `${Math.round(post.click_rate ?? 0)}%`
              : abbreviateNumber(post.sent_count)
        }
      />
    );
    const members = membersTrackSources && (
      <Metric
        {...metricProps}
        icon={LucideIcon.UserPlus}
        label="Members"
        rows={[
          { label: 'Free', value: post.free_members, icon: 'free' },
          ...(paidMembersEnabled
            ? [{ label: 'Paid', value: post.paid_members, icon: 'paid' as const }]
            : []),
        ]}
        section="growth"
        testId="statistics-members"
        title="New members"
        value={
          post.members > 0
            ? `+${admin7Design ? abbreviateNumber(post.members) : formatNumber(post.members)}`
            : '0'
        }
      />
    );

    if (admin7Design) {
      return (
        <TableRow
          key={post.post_id}
          className={cn(
            'h-[clamp(72px,5vw,80px)]',
            '@max-[400px]/ranked:shade-row-stacked',
            '@max-[400px]/ranked:flex @max-[400px]/ranked:h-auto @max-[400px]/ranked:flex-wrap @max-[400px]/ranked:gap-x-4 @max-[400px]/ranked:py-2',
          )}
        >
          <TableCell className="static w-full py-3 @max-[400px]/ranked:py-0">
            <TableRowAction className="w-full text-left" onClick={openPost}>
              <span className="block truncate text-md font-medium tracking-[-0.015em] @max-[400px]/ranked:line-clamp-2 @max-[400px]/ranked:wrap-anywhere @max-[400px]/ranked:whitespace-normal">
                {post.title}
              </span>
              <span className="mt-0.5 block truncate text-base text-muted-foreground italic">
                {post.authors && (
                  <>
                    By <span className="text-foreground/85">{post.authors}</span> &ndash;{' '}
                  </>
                )}
                {formatDisplayDate(post.published_at, siteTimezone)}
              </span>
            </TableRowAction>
          </TableCell>
          {showWebAnalytics && <TableCell className={cellClass}>{visitors}</TableCell>}
          {showNewsletter && <TableCell className={cellClass}>{newsletter}</TableCell>}
          {membersTrackSources && <TableCell className={cellClass}>{members}</TableCell>}
          {showThumbnails && (
            <TableCell className={imageClass}>
              {post.feature_image && (
                <img
                  alt=""
                  className="ml-auto size-11 rounded-[2px] object-cover"
                  src={post.feature_image}
                />
              )}
            </TableCell>
          )}
        </TableRow>
      );
    }
    return (
      <ListItem key={post.post_id} asChild>
        <div
          className={cn(
            'group flex w-full items-start justify-between gap-5 border-t border-border/50 py-4 first:border-border md:items-center',
            mobile && 'max-sm:gap-3 max-sm:first:border-t-0 max-sm:first:pt-2 max-sm:last:pb-0',
          )}
        >
          <RowPrimaryAction asChild>
            <div
              className="z-10 flex min-w-[160px] grow items-start gap-4 md:items-center lg:min-w-[320px]"
              onClick={openPost}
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
                  By {post.authors} &ndash; {formatDisplayDate(post.published_at, siteTimezone)}
                </span>
                <span className="text text-muted-foreground">{getPostStatusText(post)}</span>
              </div>
            </div>
          </RowPrimaryAction>
          <div className="flex flex-col items-end justify-center gap-0.5 text-sm md:flex-row md:items-center md:justify-end md:gap-3">
            {visitors}
            {newsletter}
            {members}
          </div>
        </div>
      </ListItem>
    );
  }

  const placeholder = isLoading ? (
    <SkeletonTable className="mt-6" />
  ) : posts.length === 0 ? (
    <EmptyIndicator
      className={admin7Design ? 'w-full py-10' : 'w-full pb-10'}
      title={`No posts ${period}`}
    >
      <LucideIcon.FileText strokeWidth={1.5} />
    </EmptyIndicator>
  ) : null;

  if (admin7Design) {
    return (
      <section className="@container/ranked" data-testid="top-posts-card">
        <h2 className="section-heading border-b pb-3 [--text-section-heading:var(--text-section-heading-lg)]">
          Top posts
        </h2>
        {placeholder ?? (
          <Table aria-label="Top posts" className="table-fixed @max-[400px]/ranked:block">
            <TableHeader className="@max-[400px]/ranked:sr-only">
              <TableRow interactive={false}>
                <TableHead className="h-11" scope="col">
                  Post
                </TableHead>
                {showWebAnalytics && (
                  <TableHead className={headClass} scope="col">
                    Visitors
                  </TableHead>
                )}
                {showNewsletter && (
                  <TableHead className={headClass} scope="col">
                    {newsletterLabel}
                  </TableHead>
                )}
                {membersTrackSources && (
                  <TableHead className={headClass} scope="col">
                    Members
                  </TableHead>
                )}
                {showThumbnails && (
                  <TableHead className={imageClass} scope="col">
                    <span className="sr-only">Feature image</span>
                  </TableHead>
                )}
              </TableRow>
            </TableHeader>
            <TableBody className="@max-[400px]/ranked:block">{posts.map(renderRow)}</TableBody>
          </Table>
        )}
      </section>
    );
  }

  return (
    <Card className="group/card w-full lg:col-span-2" data-testid="top-posts-card">
      <CardHeader className={mobile ? 'max-sm:p-4' : undefined}>
        <CardTitle className="flex items-baseline justify-between leading-snug  font-medium text-muted-foreground">
          Top posts {period}
        </CardTitle>
        <CardDescription className="hidden">Most viewed posts in this period</CardDescription>
      </CardHeader>
      <CardContent className={mobile ? 'max-sm:px-4 max-sm:pb-4' : undefined}>
        {placeholder ?? posts.map(renderRow)}
      </CardContent>
    </Card>
  );
}

export default TopPosts;
