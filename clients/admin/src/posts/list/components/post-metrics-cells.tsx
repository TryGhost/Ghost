import { AdminLink } from '@/shared/admin-link';
import { Grid, Inline, Stack, Text } from '@tryghost/shade/primitives';
import {
  getPostClickRate,
  getPostMetricColumns,
  getPostOpenRate,
  type PostMetricColumn,
  type PostMetricKey,
  type PostMetricsSettings,
} from '@/posts/list/post-metrics';
import { POST_METRIC_ICONS } from '@/posts/list/post-metric-icons';
import { PostMetricTooltip } from '@/posts/list/components/post-metric-tooltip';
import { cn, formatNumber } from '@tryghost/shade/utils';
import { getPostMetricTooltip } from '@/posts/list/post-metric-tooltips';
import type { PostListItem } from '@/posts/list/hooks/use-posts-list';
import type { PostResource } from '@/posts/list/post-resource';

interface PostMetricsCellsProps {
  post: PostListItem;
  settings: PostMetricsSettings;
  resource: PostResource;
  /**
   * Visitor and member counts, keyed by post uuid and id respectively. These
   * arrive from separate batched requests and fill in after the row has
   * rendered, so a slow analytics service can't hold up the list.
   */
  visitorCounts?: Record<string, number>;
  memberCounts?: Record<string, { free: number; paid: number }>;
  paidMembersEnabled?: boolean;
  className?: string;
  hideEmailMetrics?: boolean;
  editorial: boolean;
  analyticsPath?: string;
  hasAdminAccess?: boolean;
}

const EMAIL_KEYS: PostMetricKey[] = ['opens', 'clicks', 'sent'];

function metricValue(
  column: PostMetricColumn,
  post: PostListItem,
  visitorCounts?: Record<string, number>,
  memberCounts?: Record<string, { free: number; paid: number }>,
): string {
  switch (column.key) {
    case 'visitors':
      return formatNumber(visitorCounts?.[post.uuid ?? ''] ?? 0);
    case 'opens':
      return `${getPostOpenRate(post)}%`;
    case 'clicks':
      return `${getPostClickRate(post)}%`;
    case 'sent':
      return formatNumber(post.email?.email_count ?? 0);
    case 'members': {
      const counts = memberCounts?.[post.id];
      return formatNumber((counts?.free ?? 0) + (counts?.paid ?? 0));
    }
    default:
      return '';
  }
}

/**
 * The right-hand metric columns. Which appear is decided by `post-metrics.ts`;
 * each links into the matching analytics tab.
 *
 * The columns are grouped before rendering because the hover panel belongs to
 * the *group*, not the column: one "Newsletter performance" tooltip covers
 * Opens, Clicks and Sent. One trigger per column would
 * flash the identical panel closed and open again as the pointer crossed from
 * Opens to Clicks.
 */
export function PostMetricsCells({
  post,
  settings,
  resource,
  visitorCounts,
  memberCounts,
  paidMembersEnabled,
  className,
  hideEmailMetrics,
  editorial,
  analyticsPath,
  hasAdminAccess,
}: PostMetricsCellsProps) {
  const members = memberCounts?.[post.id];
  const visitors = visitorCounts?.[post.uuid ?? ''];
  const columns = getPostMetricColumns(post, settings, resource).filter(({ key }) => {
    if (hideEmailMetrics && EMAIL_KEYS.includes(key)) {
      return false;
    }
    if (!editorial) {
      return true;
    }
    // A missing count (including a request still in flight) is different from zero.
    if (key === 'visitors' || key === 'members') {
      return (
        (resource === 'pages' || !post.email_only) &&
        (key === 'visitors' ? visitors !== undefined : members !== undefined)
      );
    }
    if (
      resource === 'pages' ||
      post.email?.status === 'failed' ||
      typeof post.email?.email_count !== 'number'
    ) {
      return false;
    }
    if (key === 'opens') {
      return typeof post.email.opened_count === 'number';
    }
    if (key === 'clicks') {
      return typeof post.count?.clicks === 'number';
    }
    return true;
  });
  const shown = new Set(columns.map((column) => column.key));

  if (columns.length === 0) {
    return null;
  }

  const groups: PostMetricColumn[][] = [];

  columns.forEach((column) => {
    const previous = groups[groups.length - 1];
    const joinsPrevious =
      EMAIL_KEYS.includes(column.key) &&
      previous !== undefined &&
      EMAIL_KEYS.includes(previous[0].key);

    if (joinsPrevious) {
      previous.push(column);
    } else {
      groups.push([column]);
    }
  });

  const tooltipInputs = {
    visitors,
    freeMembers: members?.free,
    paidMembers: members?.paid,
    paidMembersEnabled,
    showOpens: shown.has('opens'),
    showClicks: shown.has('clicks'),
  };

  if (editorial) {
    // Pack the available figures to the right. Opens and Clicks share a
    // single hover target so the panel stays open across the gap.
    const figures = (
      <Grid
        className="ml-auto w-full max-w-[348px] auto-cols-[25%] grid-flow-col grid-cols-none grid-rows-1"
        gap="none"
        id={`post-metrics-${post.id}`}
        justify="end"
      >
        {groups.map((group) => (
          <PostMetricTooltip
            key={group[0].key}
            {...getPostMetricTooltip(group[0].key, post, tooltipInputs)}
            editorial
          >
            <Grid
              className={group.length === 2 ? 'col-span-2' : undefined}
              columns={group.length === 2 ? 2 : 1}
              gap="none"
            >
              {group.map((column) => (
                <Stack key={column.key} align="end" className="min-w-0 @[660px]:gap-1.5" gap="xs">
                  <span className="max-w-full truncate text-[14px] leading-[22px] font-normal tracking-[-0.015em] text-foreground tabular-nums">
                    {metricValue(column, post, visitorCounts, memberCounts)}
                  </span>
                  <span className="text-[12px] leading-4 text-muted-foreground transition-colors group-hover/stats:text-foreground group-focus-visible/stats:text-foreground @[560px]:@max-[840px]:text-[11px]">
                    {column.label}
                  </span>
                </Stack>
              ))}
            </Grid>
          </PostMetricTooltip>
        ))}
      </Grid>
    );
    // The analytics route is admin-only. Web-only tracking can still
    // provide a tab link even when there is no overview action.
    if (resource === 'pages' || !hasAdminAccess) {
      return <div className="relative z-10 py-2">{figures}</div>;
    }
    return (
      <AdminLink
        aria-describedby={`post-metrics-${post.id}`}
        aria-label={`View analytics for ${post.title}`}
        className="group/stats relative z-10 block rounded-sm py-2 text-foreground no-underline hover:no-underline focus-visible:ring-1"
        data-testid="post-list-item-action"
        to={analyticsPath ?? `/posts/analytics/${post.id}/${columns[0].tab}`}
        data-ignore-select
      >
        {figures}
      </AdminLink>
    );
  }

  return (
    // Hidden below 1200px: on a narrow window there is no room for both the
    // title and four columns, so the columns drop rather than crowd the title.
    //
    // The literal 1200 rather than a named breakpoint: Shade's nearest is
    // `sidebarlg` at 1240px, which exists to describe the sidebar and would
    // tie this rule to something it has nothing to do with.
    <Inline align="center" className={cn('shrink-0 max-[1200px]:hidden', className)} gap="md">
      {groups.map((group) => {
        const tooltip = getPostMetricTooltip(group[0].key, post, tooltipInputs);

        return (
          <PostMetricTooltip key={group[0].key} rows={tooltip.rows} title={tooltip.title}>
            <Inline align="center" gap="md">
              {group.map((column) => {
                const Icon = POST_METRIC_ICONS[column.key];
                const value = metricValue(column, post, visitorCounts, memberCounts);
                const content = (
                  <Inline align="center" gap="xs" justify="end">
                    <Icon className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.5} />
                    {/* Small and unbolded: the figures are
                                          secondary to the title, not competing
                                          with it. */}
                    <Text className="font-mono" size="sm">
                      {value}
                    </Text>
                  </Inline>
                );

                if (resource === 'pages') {
                  return (
                    <span
                      key={column.key}
                      aria-label={`${column.label}: ${value}`}
                      className="min-w-16"
                      title={column.label}
                      data-ignore-select
                      data-row-secondary
                    >
                      {content}
                    </span>
                  );
                }

                return (
                  <a
                    key={column.key}
                    // Named for assistive tech, because the
                    // column no longer says what it is: the
                    // icon replaced the text label, and an
                    // unlabelled icon beside a bare number
                    // is "0%" with no subject.
                    aria-label={`${column.label}: ${value}`}
                    // A fixed floor on the width so the
                    // figures line up in columns down the
                    // list and can be scanned. It is a
                    // *minimum*, so a long value like
                    // "1,000" grows the block rather than
                    // being clipped.
                    //
                    // It costs even spacing, and that trade
                    // is deliberate: with the content
                    // right-aligned inside the box, a short
                    // value leaves slack on its left, so
                    // the space you see between two blocks
                    // is the 12px gap plus that slack while
                    // the space to the button is a true
                    // 12px. Scannable columns are worth
                    // more here than an even rhythm.
                    className="min-w-16 no-underline"
                    href={`#/posts/analytics/${post.id}/${column.tab}`}
                    title={column.label}
                    // Not part of row selection — Phase 6 relies on this.
                    data-ignore-select
                  >
                    {content}
                  </a>
                );
              })}
            </Inline>
          </PostMetricTooltip>
        );
      })}
    </Inline>
  );
}
