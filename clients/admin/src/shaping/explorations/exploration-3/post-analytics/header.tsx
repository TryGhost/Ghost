import GiftLinkModal from '@/posts/analytics/modals/gift-link-modal';
import PostShareModal from '@/shared/analytics/post-share-modal';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Indicator,
  Navbar,
  PageMenu,
  PageMenuItem,
} from '@tryghost/shade/components';
import { H1 } from '@tryghost/shade/primitives';
import { LucideIcon, cn, formatNumber } from '@tryghost/shade/utils';
import { usePageChrome } from '@tryghost/shade/page-templates';
import { useAnalyticsData } from '@/shared/analytics/use-analytics-data';
import { editorReturnState } from '@/editor/api';
import { usePostAnalytics } from '@/posts/analytics/providers/post-analytics-context';
import { giftAccessLabel } from '@/posts/analytics/utils/gift-link';
import {
  isPublishedOnly,
  trackEvent,
  useActiveVisitors,
  useLocation,
  useNavigate,
} from '@tryghost/admin-x-framework';
import {
  useMembersTrackSources,
  useWebAnalyticsEnabled,
} from '@tryghost/admin-x-framework/api/settings';
import { useCanManageGiftLink } from '@/posts/analytics/hooks/use-can-manage-gift-link';
import { postsDataType, useDeletePost } from '@tryghost/admin-x-framework/api/posts';
import { useHandleError } from '@tryghost/admin-x-framework/hooks';
import { useQueryClient } from '@tanstack/react-query';
import { useEmailSendingStatusContext } from '@/posts/analytics/email-sending-status/email-sending-status-context';

// EXPLORATION ONLY — never merge (see src/shaping/README.md).
//
// Exploration 3's post analytics header: a copy of
// posts/analytics/components/post-analytics-header.tsx, swapped in on every
// post analytics tab (post-analytics-header.tsx picks it). What's different:
//
// - Nothing under the title; the author, dates and sending status are in
//   Overview's right column (sidebar.tsx)
// - The reading count and actions stay in line with the breadcrumbs, as
//   member detail's actions: the count, the subtle ⋯ menu (Edit post, View in browser, Delete post), then a Share
//   button
// - "Reading now" is a book icon with the count beside it, and Shade's
//   Indicator over the icon's top right, pulsing green while anyone is reading

/**
 * Readers on the post right now: a book icon, the count beside it, and
 * Shade's Indicator over the icon's top right: success and pulsing (active)
 * while anyone is reading, a grey outline (inactive) with nobody reading,
 * and a grey pulse while loading, when the count is blank.
 */
const ReadingNow: React.FC<{ count: number; isLoading: boolean }> = ({ count, isLoading }) => {
  const live = !isLoading && count > 0;
  return (
    <div
      aria-label={isLoading ? 'Readers right now' : `${formatNumber(count)} reading now`}
      className="flex items-center gap-1.5 text-foreground"
      role="img"
      title="Active readers in the last 5 minutes · Updates every 60 seconds"
    >
      <span className="relative inline-flex">
        <LucideIcon.BookOpen size={16} strokeWidth={1.5} />
        <span className="absolute -top-1 -right-1 flex">
          <Indicator
            // A ring in the page colour keeps the dot clear of the icon's lines
            className="ring-2 ring-background"
            size="sm"
            state={isLoading || live ? 'active' : 'inactive'}
            variant={live ? 'success' : 'neutral'}
          />
        </span>
      </span>
      <span className="min-w-[1ch] font-mono tabular-nums">
        {isLoading ? '' : formatNumber(count)}
      </span>
    </div>
  );
};

/**
 * Holds the header and its tabs together, sticky as a whole, where `sticky`;
 * otherwise only the tabs stick. The breadcrumb and action row scrolls away,
 * and it sticks with the post's row where a list page's collapsed header row sits, 24px from
 * the top, level with the sidebar's menu. It stays below overlays (z-50) and
 * above the content, which keeps its own raised layers, like the newsletter
 * charts' hover cards (z-50), to itself (PostAnalyticsContent).
 */
const HeaderChrome = React.forwardRef<
  HTMLDivElement,
  { sticky: boolean; children: React.ReactNode }
>(({ sticky, children }, ref) =>
  sticky ? (
    <div
      ref={ref}
      className="sticky top-[calc(24px-var(--large-title-space)-var(--control-height)-16px)] z-40 -mx-(--page-gutter) bg-background px-(--page-gutter)"
    >
      {children}
    </div>
  ) : (
    <>{children}</>
  ),
);
HeaderChrome.displayName = 'HeaderChrome';

// How far back up the page scrolls before a collapsed header expands again:
// more than collapsing takes out of the page, so the change in height can't
// flip it straight back
const EXPAND_MARGIN = 160;

// Each tab renders its own header, so whether it was collapsed, and where it
// sticks, are kept here across tab switches for the post they belong to
const collapseMemory: { postId?: string; collapsed: boolean; stickPoint?: number } = {
  collapsed: false,
};

/**
 * True once the page scrolls past the point where the sticky header sticks,
 * measured once, and false again only well above it (EXPAND_MARGIN), so the
 * header changes once per crossing rather than on every scroll step. Scroll
 * anchoring is off on the scrolling container meanwhile, so the browser
 * doesn't shift the scroll as the header changes height.
 *
 * Switching tabs keeps it as it was: a collapsed header starts collapsed,
 * with the page scrolled to where it sticks, and stays so until the next
 * scroll.
 */
const useStuck = (
  ref: React.RefObject<HTMLDivElement | null>,
  enabled: boolean,
  postId: string | undefined,
) => {
  const remembered = enabled && collapseMemory.postId === postId && collapseMemory.collapsed;
  const [stuck, setStuck] = useState(remembered);
  useEffect(() => {
    const el = ref.current;
    if (!enabled || !el) {
      setStuck(false);
      return;
    }
    let scroller = el.parentElement;
    while (scroller && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)) {
      scroller = scroller.parentElement;
    }
    const scrollTop = () => (scroller ? scroller.scrollTop : window.scrollY);
    const containerTop = () => (scroller ? scroller.getBoundingClientRect().top : 0);

    // The scroll position where the header sticks: its place in the page,
    // less its sticky `top`. Measured while it isn't stuck; once it is, its
    // place is the sticky one, so the last measurement stands in
    const stickyTop = parseFloat(getComputedStyle(el).top) || 0;
    const offset = el.getBoundingClientRect().top - containerTop();
    const isStuckNow = scrollTop() > 0 && offset <= stickyTop + 0.5;
    const stickPoint =
      isStuckNow && collapseMemory.stickPoint !== undefined
        ? collapseMemory.stickPoint
        : offset + scrollTop() - stickyTop;
    collapseMemory.stickPoint = stickPoint;
    collapseMemory.postId = postId;

    const previousAnchor = scroller?.style.overflowAnchor ?? '';
    if (scroller) {
      scroller.style.overflowAnchor = 'none';
    }

    // The page is always tall enough to scroll to where the header sticks,
    // so every tab can collapse it, even a short one (Growth) or one whose
    // content is still loading, and a collapsed header stays tight at the top
    const page = el.parentElement;
    const previousMinHeight = page?.style.minHeight ?? '';
    const keepRoom = (on: boolean) => {
      if (!page) {
        return;
      }
      if (!on) {
        page.style.minHeight = previousMinHeight;
        return;
      }
      const viewport = scroller ? scroller.clientHeight : window.innerHeight;
      const pageTop = page.getBoundingClientRect().top - containerTop() + scrollTop();
      page.style.minHeight = `${Math.ceil(stickPoint + 1 + viewport - pageTop)}px`;
    };

    keepRoom(true);

    let current = remembered;
    // Arriving collapsed: scroll to where it sticks, if the page is above it
    if (current && scrollTop() < stickPoint + 1) {
      (scroller ?? window).scrollTo({ top: stickPoint + 1 });
    }

    let frame = 0;
    const check = () => {
      frame = 0;
      const top = scrollTop();
      const next = current ? top > Math.max(stickPoint - EXPAND_MARGIN, 1) : top > stickPoint;
      if (next !== current) {
        current = next;
        collapseMemory.collapsed = next;
        setStuck(next);
      }
    };
    const schedule = () => {
      if (!frame) {
        frame = requestAnimationFrame(check);
      }
    };
    if (!remembered) {
      check();
    }
    const target: HTMLElement | Window = scroller ?? window;
    target.addEventListener('scroll', schedule, { passive: true });
    return () => {
      target.removeEventListener('scroll', schedule);
      cancelAnimationFrame(frame);
      keepRoom(false);
      if (scroller) {
        scroller.style.overflowAnchor = previousAnchor;
      }
    };
  }, [ref, enabled, postId]);
  return stuck;
};

export interface PostAnalyticsHeaderProps {
  currentTab?: string;
  children?: React.ReactNode;
}

const Exploration3PostAnalyticsHeader: React.FC<PostAnalyticsHeaderProps> = ({
  currentTab,
  children,
}) => {
  // Where list pages show their titles large (admin7Design), the post's title
  // goes large too, a step down as it can run long, under the same space.
  const { largeTitles } = usePageChrome();
  // Once the header sticks, the image and title shrink and the title runs
  // to one truncated line
  const chromeRef = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const location = useLocation();
  const webAnalyticsEnabled = useWebAnalyticsEnabled();
  const membersTrackSources = useMembersTrackSources();
  const queryClient = useQueryClient();
  const { mutateAsync: deletePost } = useDeletePost();
  const handleError = useHandleError();
  const [showDeleteDialog, setShowDeleteDialog] = useState(false);
  const [isShareOpen, setIsShareOpen] = useState(false);
  const [isGiftLinkOpen, setIsGiftLinkOpen] = useState(false);
  const { site, statsConfig } = useAnalyticsData();
  const { post, isPostLoading, postId } = usePostAnalytics();
  const condensed = useStuck(chromeRef, largeTitles, postId);
  const { hasNewsletterAnalytics } = useEmailSendingStatusContext();
  const canManageGiftLink = useCanManageGiftLink(post);
  const editorPath = `/editor/post/${postId}`;

  // Track once per open — canManageGiftLink can flip while the modal is open
  // (current-user query resolving), which must not re-fire the event.
  const shareOpenTrackedRef = useRef(false);
  useEffect(() => {
    if (!isShareOpen) {
      shareOpenTrackedRef.current = false;
      return;
    }
    if (shareOpenTrackedRef.current) {
      return;
    }
    shareOpenTrackedRef.current = true;
    trackEvent('Share Modal Opened', {
      giftLinkShown: canManageGiftLink,
      source: 'post-analytics',
    });
  }, [isShareOpen, canManageGiftLink]);

  // Use the active visitors hook with post-specific filtering
  const { activeVisitors, isLoading: isActiveVisitorsLoading } = useActiveVisitors({
    postUuid: post?.uuid,
    statsConfig,
    enabled: webAnalyticsEnabled,
  });

  // Determine which tabs to show based on post type and settings
  const availableTabs = useMemo(() => {
    if (!post) {
      return [];
    }
    const tabs = [];

    // Only show Overview and Web tabs if it's NOT a published-only post with web analytics disabled
    const isPublishedOnlyWithoutWebAnalytics = isPublishedOnly(post) && !webAnalyticsEnabled;
    if (!isPublishedOnlyWithoutWebAnalytics) {
      tabs.push('Overview');
      if (!post.email_only && webAnalyticsEnabled) {
        tabs.push('Web');
      }
    }
    if (hasNewsletterAnalytics) {
      tabs.push('Newsletter');
    }
    // Only show Growth tab if member source tracking is enabled
    if (membersTrackSources) {
      tabs.push('Growth');
    }

    return tabs;
  }, [post, webAnalyticsEnabled, membersTrackSources, hasNewsletterAnalytics]);

  const shareAction = !post?.email_only && (
    <PostShareModal
      author={post?.authors?.[0]?.name || ''}
      canShareAsGift={canManageGiftLink}
      description=""
      faviconURL={site?.icon || ''}
      featureImageURL={post?.feature_image ?? undefined}
      giftAccessLabel={giftAccessLabel(post?.visibility)}
      open={isShareOpen}
      postExcerpt={post?.excerpt || ''}
      postTitle={post?.title}
      postURL={post?.url}
      siteTitle={site?.title || ''}
      onClose={() => setIsShareOpen(false)}
      onOpenChange={setIsShareOpen}
      onShareAsGift={() => {
        setIsShareOpen(false);
        setIsGiftLinkOpen(true);
      }}
    >
      <Button variant="outline" onClick={() => setIsShareOpen(true)}>
        <LucideIcon.Share />
        Share
      </Button>
    </PostShareModal>
  );

  const performDelete = async () => {
    if (!post) {
      return;
    }
    try {
      await deletePost({ id: postId });
      // `refetchType: 'none'`: this screen's own read of the post is still mounted.
      void queryClient.invalidateQueries({ queryKey: [postsDataType], refetchType: 'none' });
      setShowDeleteDialog(false);
      navigate('/posts/');
    } catch (e) {
      handleError(e);
    }
  };

  // Member detail's actions menu (member-actions-menu.tsx): the same
  // subtle ⋯ button, before the main action
  const moreActions = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          aria-label="Post actions"
          className="size-(--control-height)"
          size="icon"
          variant="subtle"
        >
          <LucideIcon.Ellipsis size={16} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuGroup>
          <DropdownMenuItem
            onClick={() => {
              navigate(editorPath, {
                state: editorReturnState(`${location.pathname}${location.search}`),
              });
            }}
          >
            <LucideIcon.Pen />
            Edit post
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <a href={post?.url} rel="noopener noreferrer" target="_blank">
              <LucideIcon.ExternalLink />
              View in browser
            </a>
          </DropdownMenuItem>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuItem
            className="text-destructive focus:text-destructive"
            onClick={() => setShowDeleteDialog(true)}
          >
            <LucideIcon.Trash />
            Delete post
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  return (
    <>
      <HeaderChrome ref={chromeRef} sticky={largeTitles}>
        <header
          className={cn(
            'z-50 -mx-(--page-gutter)',
            largeTitles ? 'bg-background' : 'bg-white/70 backdrop-blur-md dark:bg-background',
          )}
        >
          <div
            className={cn(
              'relative flex min-h-[102px] w-full items-start justify-between gap-5 px-(--page-gutter) pb-0',
              largeTitles ? 'pt-(--large-title-space)!' : 'pt-[28px]!',
            )}
            data-header="header"
          >
            {/* 16px between the breadcrumbs and the post's row */}
            <div className="flex w-full flex-col gap-4">
              <div className="flex w-full flex-col flex-wrap justify-between md:flex-row md:items-center">
                <Breadcrumb>
                  <BreadcrumbList>
                    <BreadcrumbItem>
                      <BreadcrumbLink asChild>
                        <button
                          className="cursor-pointer rounded-sm focus-visible:ring-1 focus-visible:ring-focus-ring focus-visible:outline-hidden"
                          type="button"
                          onClick={() => navigate('/analytics/')}
                        >
                          Analytics
                        </button>
                      </BreadcrumbLink>
                    </BreadcrumbItem>
                    <BreadcrumbSeparator />
                    <BreadcrumbItem>
                      <BreadcrumbPage>Post analytics</BreadcrumbPage>
                    </BreadcrumbItem>
                  </BreadcrumbList>
                </Breadcrumb>
                {/* Readers right now, then the actions, in line with the
                    breadcrumbs as member detail's */}
                {post && (
                  <div className="flex items-center gap-2">
                    {webAnalyticsEnabled && !post.email_only && (
                      <div className="mr-3">
                        <ReadingNow count={activeVisitors} isLoading={isActiveVisitorsLoading} />
                      </div>
                    )}
                    {moreActions}
                    {shareAction}
                  </div>
                )}
              </div>
              {!isPostLoading && (
                // The post's row: its image and title. The tabs 24px under it
                // (8px here, 16px above the tabs). The image 173px wide, 108px
                // tall, 64px wide and the title one line once the header sticks.
                <div
                  className={cn(
                    'flex items-start gap-6 transition-[padding] duration-200 ease-out motion-reduce:transition-none md:items-center',
                    !condensed && 'pb-2',
                  )}
                >
                  {post?.feature_image && (
                    <div
                      className={cn(
                        'aspect-[16/10] w-full shrink-0 rounded-sm bg-cover bg-center transition-[max-width] duration-200 ease-out motion-reduce:transition-none',
                        condensed ? 'max-w-[64px]' : 'max-w-[160px] md:max-w-[173px]',
                      )}
                      style={{
                        backgroundImage: `url(${post.feature_image})`,
                      }}
                    ></div>
                  )}
                  <div className="min-w-0 flex-1">
                    <H1
                      className={cn(
                        '-ml-px indent-0 transition-[font-size] duration-200 ease-out motion-reduce:transition-none',
                        condensed ? 'truncate' : 'max-w-[720px] text-balance',
                        largeTitles
                          ? condensed
                            ? // The collapsed title of list pages' headers, as
                              // Analytics' (Shade's PageHeader.Title)
                              'text-lg! leading-[1.15]! font-semibold! tracking-[0.1px]!'
                            : 'text-[length:var(--large-title-size-sm)]! leading-[1.15]! font-title! tracking-[-0.025em]!'
                          : '!text-xl md:leading-[1.2em]',
                      )}
                      data-header="header-title"
                    >
                      {post?.title}
                    </H1>
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>
        <Navbar
          className={cn(
            'transform-gpu flex-col items-start gap-y-0 border-none pb-4 transition-[padding] duration-200 ease-out motion-reduce:transition-none lg:flex-row lg:items-center',
            // Collapsed, closer to the one-line title
            condensed ? 'pt-2' : 'pt-4',
            largeTitles
              ? 'bg-background'
              : 'sticky top-0 z-50 bg-white/70 backdrop-blur-md dark:bg-background',
          )}
        >
          {!isPostLoading && (
            <PageMenu className="min-h-[34px]" value={currentTab} responsive>
              {availableTabs.includes('Overview') && (
                <PageMenuItem
                  value="Overview"
                  onClick={() => {
                    navigate(`/posts/analytics/${postId}`);
                  }}
                >
                  Overview
                </PageMenuItem>
              )}
              {availableTabs.includes('Web') && (
                <PageMenuItem
                  value="Web"
                  onClick={() => {
                    navigate(`/posts/analytics/${postId}/web`);
                  }}
                >
                  Web traffic
                </PageMenuItem>
              )}
              {availableTabs.includes('Newsletter') && (
                <PageMenuItem
                  value="Newsletter"
                  onClick={() => {
                    navigate(`/posts/analytics/${postId}/newsletter`);
                  }}
                >
                  Newsletter
                </PageMenuItem>
              )}
              {availableTabs.includes('Growth') && (
                <PageMenuItem
                  value="Growth"
                  onClick={() => {
                    navigate(`/posts/analytics/${postId}/growth`);
                  }}
                >
                  Growth
                </PageMenuItem>
              )}
            </PageMenu>
          )}
          {children}
        </Navbar>
      </HeaderChrome>

      {canManageGiftLink && postId && (
        <GiftLinkModal
          key={postId}
          open={isGiftLinkOpen}
          postId={postId}
          source="share-modal"
          onOpenChange={setIsGiftLinkOpen}
        />
      )}

      <AlertDialog open={showDeleteDialog} onOpenChange={setShowDeleteDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Are you sure you want to delete this post?</AlertDialogTitle>
            <AlertDialogDescription>
              You&apos;re about to delete &quot;<strong>{post?.title}</strong>&quot;. This is
              permanent! We warned you, k?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-red-600 text-white hover:bg-red-700"
              onClick={() => void performDelete()}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
};

export default Exploration3PostAnalyticsHeader;
