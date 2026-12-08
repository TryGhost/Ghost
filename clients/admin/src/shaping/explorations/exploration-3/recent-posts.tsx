import FeatureImagePlaceholder from '@/shared/feature-image-placeholder';
import LatestPostBox from './latest-post-box';
import React from 'react';
import { LucideIcon, cn, formatNumber } from '@tryghost/shade/utils';
import { Stack, Text } from '@tryghost/shade/primitives';
import { EmptyIndicator, SkeletonTable } from '@tryghost/shade/components';
import { type Post, useLocation, useNavigate } from '@tryghost/admin-x-framework';
import { editorReturnState } from '@/editor/api';
import { getPostDestination } from '@/analytics/utils/url-helpers';
import { getSiteTimezone } from '@tryghost/admin-x-framework/utils/get-site-timezone';
import { useAnalyticsData } from '@/shared/analytics/use-analytics-data';
import type { PostListItem } from '@/posts/list/hooks/use-posts-list';
import { getPostDateTooltip, getPostMetaParts } from '@/posts/list/post-row-copy';
import { useBrowsePosts } from '@tryghost/admin-x-framework/api/posts';
import {
  useMembersTrackSources,
  useWebAnalyticsEnabled,
} from '@tryghost/admin-x-framework/api/settings';
import { useLatestPostStats } from '@/analytics/hooks/use-latest-post-stats';
import { usePostStats } from '@tryghost/admin-x-framework/api/stats';

// EXPLORATION ONLY — never merge (see src/shaping/README.md).
//
// Exploration 3's Recent posts, after Zimo's Vision prototype: the latest
// post in a grey box, a third wide (latest-post-box.tsx),
// and the posts before it in a list beside it, two thirds wide, on the same
// columns and 40px gap as the stat cards above. The list is a member detail
// section, as the other tabs' lists: the 21px section heading over a
// hairline, with its column labels (Visitors, Members) in the title row.
// Each row is the post's thumbnail, title and byline, then its numbers, with
// a hairline between rows as in the Vision. The whole row opens the post's
// analytics (or the editor, with nothing to show).

// The latest post sits in the box, so the list starts from the one before
const LIST_COUNT = 5;

type RecentPost = Post & {
  authors?: { name?: string }[];
  feature_image?: string | null;
  email?: unknown;
};

const usePostOpener = (post: RecentPost) => {
  const navigate = useNavigate();
  const location = useLocation();
  const webAnalytics = useWebAnalyticsEnabled();
  const membersTrackSources = useMembersTrackSources() ?? false;

  return () => {
    const destination = getPostDestination({
      postId: post.id,
      hasEmailData: Boolean(post.email),
      analytics: { webAnalytics, membersTrackSources },
    });
    const opensEditor = destination.startsWith('/editor/');
    navigate(destination, {
      state: opensEditor ? editorReturnState(`${location.pathname}${location.search}`) : undefined,
    });
  };
};

// The posts list's thumbnail (posts/list/components/post-list-row.tsx)
const FEATURE_IMAGE_GEOMETRY = 'aspect-[16/10] w-[80px] shrink-0 rounded-sm lg:w-[100px]';

// The number columns, under their labels in the title row
const NUMBER_COL = 'w-[88px] shrink-0 text-right';

// A row as the posts list draws it (posts/list/components/post-list-row.tsx):
// the thumbnail, the title and the "By ... - date" line under it, then its
// visitors and new members in the columns. The whole row opens the post's
// analytics (or the editor).
const PostRow: React.FC<{ post: RecentPost }> = ({ post }) => {
  const webAnalytics = useWebAnalyticsEnabled();
  const openPost = usePostOpener(post);
  const { settings } = useAnalyticsData();
  const { data } = usePostStats(post.id, { enabled: Boolean(post.id) });
  const stats = data?.stats?.[0];
  const listItem = post as unknown as PostListItem;
  const timezone = getSiteTimezone(settings);
  const metaParts = getPostMetaParts(listItem, { timezone });
  const dateTooltip = getPostDateTooltip(listItem, { timezone });

  return (
    <div className="relative isolate flex items-center gap-3 border-b border-border before:absolute before:-inset-x-3 before:inset-y-0 before:-z-10 before:rounded-sm before:bg-muted/60 before:opacity-0 before:transition-opacity last:border-b-0 hover:before:opacity-100 has-[button:focus-visible]:before:opacity-100">
      <button
        className="flex min-w-0 flex-1 cursor-pointer items-start gap-4 py-4 text-left outline-none"
        type="button"
        onClick={openPost}
      >
        {post.feature_image ? (
          <div
            className={cn(FEATURE_IMAGE_GEOMETRY, 'bg-muted bg-cover bg-center')}
            role="presentation"
            style={{ backgroundImage: `url(${JSON.stringify(post.feature_image)})` }}
          />
        ) : (
          <FeatureImagePlaceholder className={cn(FEATURE_IMAGE_GEOMETRY, 'p-0')} />
        )}
        <Stack className="min-w-0 flex-1" gap="xs">
          <Text as="h3" className="truncate tracking-normal" weight="semibold">
            {post.title}
          </Text>
          {/* The posts list's second line, from its own helpers: "By Aron
              Lemke - in News - 22 Oct 2026", a missing part taking its dash
              with it */}
          {metaParts.length > 0 && (
            <Text className="truncate" size="sm" title={dateTooltip} tone="secondary">
              {metaParts.join(' - ')}
            </Text>
          )}
        </Stack>
      </button>
      {webAnalytics && (
        <span className={cn(NUMBER_COL, 'font-mono text-md')}>
          {formatNumber(stats?.visitors ?? 0)}
        </span>
      )}
      <span className={cn(NUMBER_COL, 'font-mono text-md')}>
        {formatNumber(stats?.member_delta ?? 0)}
      </span>
    </div>
  );
};

const RecentPostsList: React.FC<{ className?: string }> = ({ className }) => {
  const webAnalytics = useWebAnalyticsEnabled();
  const { data, isLoading } = useBrowsePosts({
    searchParams: {
      filter: 'status:[published,sent]',
      order: 'published_at DESC',
      limit: String(LIST_COUNT + 1),
      include: 'authors,tags,email',
    },
  });
  const posts = ((data?.posts ?? []) as RecentPost[]).slice(1);

  return (
    <section className={cn('flex min-w-0 flex-col', className)} data-testid="recent-posts">
      {/* Member detail's section heading, as the other tabs' titles
          (web-traffic.css): 21px over a hairline 16px under it, the column
          column labels at its right over their numbers */}
      <div className="flex items-center gap-3 border-b border-border pb-4">
        <h3 className="section-heading flex-1 [--text-section-heading:var(--text-section-heading-lg)]">
          Top posts
        </h3>
        {webAnalytics && <span className={cn('column-label', NUMBER_COL)}>Visitors</span>}
        <span className={cn('column-label', NUMBER_COL)}>Members</span>
      </div>

      {isLoading ? (
        <SkeletonTable className="mt-4" />
      ) : posts.length === 0 ? (
        <EmptyIndicator className="w-full py-20" title="No earlier posts">
          <LucideIcon.FileText strokeWidth={1.5} />
        </EmptyIndicator>
      ) : (
        posts.map((post) => <PostRow key={post.id} post={post} />)
      )}
    </section>
  );
};

// The latest post a third wide, the list two thirds; stacked below lg
const RecentPosts: React.FC = () => {
  const { data: latestPostStats, isLoading } = useLatestPostStats();

  return (
    <div className="grid grid-cols-1 gap-10 lg:grid-cols-3">
      <LatestPostBox isLoading={isLoading} latestPostStats={latestPostStats} />
      <RecentPostsList className="lg:col-span-2" />
    </div>
  );
};

export default RecentPosts;
