import PostShareModal from '@/shared/analytics/post-share-modal';
import React, { useEffect, useState } from 'react';
import { LucideIcon, cn, formatNumber } from '@tryghost/shade/utils';
import { formatPostTime } from '@/posts/list/post-time';
import { type LatestPostWithStats } from '@/analytics/hooks/use-latest-post-stats';
import { type Post, getPostMetricsToDisplay, trackEvent } from '@tryghost/admin-x-framework';
import { CAPS_LABEL } from '@/shaping/explorations/exploration-1/type';
import {
  Badge,
  Button,
  Skeleton,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@tryghost/shade/components';
import { editorReturnState } from '@/editor/api';
import { getPostDestination } from '@/analytics/utils/url-helpers';
import { getSiteTimezone } from '@tryghost/admin-x-framework/utils/get-site-timezone';
import { useAnalyticsData } from '@/shared/analytics/use-analytics-data';
import { useLocation, useNavigate } from '@tryghost/admin-x-framework';
import {
  useMembersTrackSources,
  useWebAnalyticsEnabled,
} from '@tryghost/admin-x-framework/api/settings';

// EXPLORATION ONLY — never merge (see src/shaping/README.md).
//
// Exploration 3's latest post, in Exploration 4's layout (exploration-4/
// latest-post-box.tsx): the feature image full bleed with a "Latest" badge
// on it, the title and byline, Edit and Share as round icon buttons under
// them, a rule, Members and Unique visitors, and "View analytics" pinned to
// the bottom. Exploration 3's own colours: the grey box (gray-100) with the
// page's text colours, and the posts list's byline ("By Aron Lemke - 26 Oct
// 2026").

// Member detail's label above a value
const LABEL = 'stat-label';

// The "Latest" badge: Shade's Badge, a pill, in the page's own
// colours so it reads on any image. Its text is the caps label style
// (type.ts) a size down, 11px (Shade text-xs), in the default colour.
const LATEST_BADGE = cn(
  CAPS_LABEL,
  'border-transparent bg-background text-xs font-medium tracking-wide text-foreground uppercase',
);

// The card's actions, at the byline's right: Shade's icon button with no
// fill, the icon muted until hover. Each names itself in a tooltip.

const RoundAction: React.FC<{
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}> = ({ label, onClick, children }) => (
  <Tooltip>
    <TooltipTrigger asChild>
      <Button
        aria-label={label}
        className="text-muted-foreground hover:bg-transparent hover:text-foreground"
        shape="pill"
        size="icon"
        type="button"
        variant="ghost"
        onClick={onClick}
      >
        {children}
      </Button>
    </TooltipTrigger>
    <TooltipContent>{label}</TooltipContent>
  </Tooltip>
);

const Stat: React.FC<{ label: string; value: string; onClick?: () => void }> = ({
  label,
  value,
  onClick,
}) => (
  <button
    className="flex cursor-pointer flex-col items-start gap-2 text-left"
    type="button"
    onClick={onClick}
  >
    <span className={LABEL}>{label}</span>
    <span className="stat-value text-2xl font-semibold">{value}</span>
  </button>
);

interface LatestPostBoxProps {
  latestPostStats: LatestPostWithStats | null;
  isLoading: boolean;
}

const LatestPostBox: React.FC<LatestPostBoxProps> = ({ latestPostStats, isLoading }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const { site, settings } = useAnalyticsData();
  const webAnalytics = useWebAnalyticsEnabled();
  const membersTrackSources = useMembersTrackSources() ?? false;
  const [isShareOpen, setIsShareOpen] = useState(false);

  // As the real card: the share dialog never offers gift links here
  useEffect(() => {
    if (isShareOpen) {
      trackEvent('Share Modal Opened', { giftLinkShown: false, source: 'stats-overview' });
    }
  }, [isShareOpen]);

  const siteTitle =
    site.title ||
    String(settings.find((setting) => setting.key === 'title')?.value || 'Ghost Site');

  const box = 'flex h-full flex-col gap-6 overflow-hidden rounded-sm bg-gray-100 p-8';

  if (isLoading) {
    return (
      <div className={box}>
        <Skeleton className="aspect-[16/10] w-full" />
        <Skeleton className="w-3/4" />
        <Skeleton className="w-1/2" />
      </div>
    );
  }

  if (!latestPostStats) {
    return (
      <div className={cn(box, 'justify-center')}>
        <span className={LABEL}>Latest post</span>
        <span>Publish a post to see how it does.</span>
      </div>
    );
  }

  const siteTimezone = getSiteTimezone(settings);
  const metrics = getPostMetricsToDisplay(latestPostStats as Post, { membersTrackSources });
  // The API returns full author objects; the hook's type only declares name
  const authors = ((latestPostStats.authors ?? []) as { name?: string; slug?: string }[]).filter(
    (author) => author.name,
  );

  // With web analytics and member sources both off (and no email), the post
  // has no analytics to show and its destination is the editor
  const destination = getPostDestination({
    postId: latestPostStats.id,
    hasEmailData: Boolean(latestPostStats.email),
    analytics: { webAnalytics, membersTrackSources },
  });
  const opensEditor = destination.startsWith('/editor/');
  const openPost = (tab = '') =>
    navigate(opensEditor ? destination : `${destination}${tab}`, {
      state: opensEditor ? editorReturnState(`${location.pathname}${location.search}`) : undefined,
    });

  return (
    <div className={box} data-testid="latest-post">
      {/* Full bleed: out to the box's edges; the box clips its top corners */}
      {/* A "Latest" badge in its top left says what the card is; without an
          image it sits above the title instead */}
      {/* The image and the title both open the post. The image is a
          pointer-only shortcut; the title is the keyboard stop. */}
      {latestPostStats.feature_image && (
        <div
          className="relative -mx-8 -mt-8 aspect-[16/10] cursor-pointer rounded-none! bg-cover bg-center"
          style={{ backgroundImage: `url(${latestPostStats.feature_image})` }}
          onClick={() => openPost()}
        >
          <Badge className={cn(LATEST_BADGE, 'absolute top-4 left-4')} shape="pill" size="md">
            Latest
          </Badge>
        </div>
      )}

      <div className="flex flex-col gap-1">
        {!latestPostStats.feature_image && (
          <Badge className={cn(LATEST_BADGE, 'self-start')} shape="pill" size="md">
            Latest
          </Badge>
        )}
        <button
          className="cursor-pointer text-left text-xl leading-snug font-semibold wrap-anywhere"
          type="button"
          onClick={() => openPost()}
        >
          {latestPostStats.title}
        </button>
        {/* The posts list's "By Aron Lemke - 26 Oct 2026" (posts/list/
            post-row-copy.ts), its date and hover title too. Each name opens
            Posts filtered to that author's published posts. */}
        {/* The byline, then Edit and Share at its right */}
        <div className="flex items-center gap-2">
          <span
            className="min-w-0 flex-1 text-md text-muted-foreground"
            title={`Published ${formatPostTime(latestPostStats.published_at, { timezone: siteTimezone, absolute: true })}`}
          >
            {authors.length > 0 && 'By '}
            {authors.map((author, index) => (
              <React.Fragment key={author.slug ?? author.name}>
                {index > 0 && ', '}
                {author.slug ? (
                  <button
                    className="cursor-pointer transition-colors hover:text-foreground"
                    type="button"
                    onClick={() => navigate(`/posts?type=published&author=${author.slug}`)}
                  >
                    {author.name}
                  </button>
                ) : (
                  author.name
                )}
              </React.Fragment>
            ))}
            {authors.length > 0 && ' - '}
            {formatPostTime(latestPostStats.published_at, {
              timezone: siteTimezone,
              absolute: true,
              short: true,
            })}
          </span>
          <TooltipProvider delayDuration={0}>
            <div className="flex shrink-0 items-center">
              {/* No Edit button when the link at the bottom already edits */}
              {!opensEditor && (
                <RoundAction
                  label="Edit post"
                  onClick={() =>
                    navigate(`/editor/post/${latestPostStats.id}`, {
                      state: editorReturnState(`${location.pathname}${location.search}`),
                    })
                  }
                >
                  <LucideIcon.PenLine />
                </RoundAction>
              )}
              {/* Email-only posts have nothing to share, as today */}
              {!latestPostStats.email_only && (
                <RoundAction label="Share post" onClick={() => setIsShareOpen(true)}>
                  <LucideIcon.Share />
                </RoundAction>
              )}
            </div>
          </TooltipProvider>
        </div>
      </div>

      {(metrics.showMemberGrowth || (metrics.showWebMetrics && webAnalytics)) && (
        <div className="grid grid-cols-2 gap-4 border-t border-border pt-5">
          {metrics.showMemberGrowth && (
            <Stat
              label="Members"
              value={formatNumber(latestPostStats.member_delta || 0)}
              onClick={() => openPost('/growth')}
            />
          )}
          {metrics.showWebMetrics && webAnalytics && (
            <Stat
              label="Unique visitors"
              value={formatNumber(latestPostStats.visitors)}
              onClick={() => openPost('/web')}
            />
          )}
        </div>
      )}

      {/* Pinned to the bottom (the box stretches to the table's height), with
          at least 32px above: the 24px gap plus 8px */}
      <button
        className="mt-auto flex cursor-pointer items-center gap-1.5 self-start pt-2 text-base hover:underline [&_svg]:size-4 [&_svg]:stroke-[1.5px]"
        type="button"
        onClick={() => openPost()}
      >
        {opensEditor ? 'Edit post' : 'View analytics'}
        <LucideIcon.ArrowRight />
      </button>
      {/* The real card's share dialog, opened by the Share button above (not
          its own trigger, so the button can carry a tooltip) */}
      {!latestPostStats.email_only && (
        <PostShareModal
          author={authors.map((author) => author.name).join(', ')}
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
        />
      )}
    </div>
  );
};

export default LatestPostBox;
