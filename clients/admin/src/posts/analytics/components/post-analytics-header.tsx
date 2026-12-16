import { PageHeader } from '@tryghost/shade/patterns';
import GiftLinkModal from '@/posts/analytics/modals/gift-link-modal';
import PostShareModal from '@/shared/analytics/post-share-modal';
import PostAnalyticsEmailSendingStatus from '@/posts/analytics/email-sending-status/post-analytics-email-sending-status';
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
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
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Navbar,
  PageMenu,
  PageMenuItem,
} from '@tryghost/shade/components';
import { H1 } from '@tryghost/shade/primitives';
import { LucideIcon, cn, formatNumber, getScrollParent, useIsMobile } from '@tryghost/shade/utils';
import { usePageChrome } from '@tryghost/shade/page-templates';
import { useAnalyticsData } from '@/shared/analytics/use-analytics-data';
import { editorReturnState } from '@/editor/api';
import { usePostAnalytics } from '@/posts/analytics/providers/post-analytics-context';
import { getSiteTimezone } from '@tryghost/admin-x-framework/utils/get-site-timezone';
import { giftAccessLabel } from '@/posts/analytics/utils/gift-link';
import { getPostPublicationSummary } from '@/posts/analytics/utils/post-publication-summary';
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
import { useFeatureFlag, useHandleError } from '@tryghost/admin-x-framework/hooks';
import { useEmailSendingStatusContext } from '@/posts/analytics/email-sending-status/email-sending-status-context';
import { useQueryClient } from '@tanstack/react-query';

interface PostAnalyticsHeaderProps {
  currentTab?: string;
  children?: React.ReactNode;
}

const PostAnalyticsHeader: React.FC<PostAnalyticsHeaderProps> = ({ currentTab, children }) => {
  // Where list pages show their titles large (admin7Design), the post's title
  // goes large too, a step down as it can run long, under the same space.
  const { largeTitles } = usePageChrome();
  const admin7Design = useFeatureFlag('admin7Design');
  const mobile = useFeatureFlag('admin7Mobile');
  const compact = useIsMobile() && mobile;
  const sticky = largeTitles && !compact;
  const headerRef = useRef<HTMLElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const [condensed, setCondensed] = useState(false);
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
  const { settings, site, statsConfig } = useAnalyticsData();
  const { post, isPostLoading, postId } = usePostAnalytics();
  const { hasNewsletterAnalytics, isEmailSent } = useEmailSendingStatusContext();
  const canManageGiftLink = useCanManageGiftLink(post);
  const editorPath = `/editor/post/${postId}`;

  // Hand the title to the breadcrumb when it passes behind the sticky first
  // row. A new tab can mount mid-scroll, so check once before paint too.
  useLayoutEffect(() => {
    const header = headerRef.current;
    const title = titleRef.current;
    if (!sticky || !header || !title) {
      setCondensed(false);
      return;
    }
    setCondensed(title.getBoundingClientRect().bottom < header.getBoundingClientRect().bottom);
    const observer = new IntersectionObserver(
      ([entry]) => setCondensed(entry.boundingClientRect.bottom < (entry.rootBounds?.top ?? 0)),
      { root: getScrollParent(header), rootMargin: `-${header.offsetHeight}px 0px 0px` },
    );
    observer.observe(title);
    return () => observer.disconnect();
  }, [sticky, isPostLoading]);

  const publicationSummary =
    post &&
    getPostPublicationSummary(post, {
      isEmailSent,
      timezone: getSiteTimezone(settings),
    });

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

  const handleDeletePost = () => {
    if (!post) {
      return;
    }

    // We'll implement this as a controlled AlertDialog with React state
    setShowDeleteDialog(true);
  };

  const performDelete = async () => {
    if (!post) {
      return;
    }
    try {
      await deletePost({ id: postId });
      // `refetchType: 'none'`: this screen's own read of the post is still mounted.
      void queryClient.invalidateQueries({ queryKey: [postsDataType], refetchType: 'none' });
      setShowDeleteDialog(false);
      // Navigate back to posts list
      navigate('/posts/');
    } catch (e) {
      handleError(e);
    }
  };

  // At 45°, an 18.75% repeat spans 3px along each edge of the 8px square.
  // Start at 50% to center one stripe, softening each edge over half a pixel.
  const readerIndicator = admin7Design
    ? activeVisitors > 0
      ? 'bg-green'
      : 'bg-[repeating-linear-gradient(-45deg,var(--chart-gray)_50%_53.125%,var(--muted)_56.25%_62.5%,var(--chart-gray)_65.625%_68.75%)]'
    : activeVisitors
      ? 'bg-green-500'
      : 'border border-muted-foreground';
  const readerStatus = webAnalyticsEnabled && !post?.email_only && (
    <div
      className="column-label flex items-center gap-2 text-muted-foreground"
      title="Active readers in the last 5 minutes · Updates every 60 seconds"
    >
      <span>{isActiveVisitorsLoading ? '' : formatNumber(activeVisitors)} reading now</span>
      <span
        aria-hidden="true"
        className={cn(
          'size-2',
          admin7Design ? 'order-first shrink-0' : 'rounded-full',
          isActiveVisitorsLoading ? 'animate-pulse bg-muted' : readerIndicator,
        )}
      />
    </div>
  );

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
      <PageHeader.Action
        className={compact ? 'rounded-full' : undefined}
        iconOnly={compact}
        label="Share"
        primary
        onClick={() => setIsShareOpen(true)}
      >
        <LucideIcon.Share />
        {!compact && ' Share'}
      </PageHeader.Action>
    </PostShareModal>
  );

  const moreActions = (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <PageHeader.Action label="More post actions" iconOnly>
            <LucideIcon.Ellipsis />
          </PageHeader.Action>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuGroup>
            <DropdownMenuItem asChild>
              <a href={post?.url} rel="noopener noreferrer" target="_blank">
                <LucideIcon.ExternalLink />
                View in browser
              </a>
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() => {
                navigate(editorPath, {
                  state: editorReturnState(`${location.pathname}${location.search}`),
                });
              }}
            >
              <LucideIcon.Pen />
              Edit post
              {/* <DropdownMenuShortcut>⌘E</DropdownMenuShortcut> */}
            </DropdownMenuItem>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuItem
              className="text-destructive focus:text-destructive"
              onClick={handleDeletePost}
            >
              <LucideIcon.Trash />
              Delete post
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );

  const summary = !isPostLoading && (
    <div
      className={cn(
        'flex gap-6',
        admin7Design && !compact ? 'items-center' : 'items-start md:items-center',
        admin7Design && 'pt-2',
      )}
    >
      {!compact && post?.feature_image && (
        <div
          className={cn(
            'aspect-[16/10] w-full max-w-[100px] bg-cover bg-center md:max-w-[132px]',
            admin7Design ? 'self-start rounded-[2px]' : 'rounded-md',
          )}
          style={{
            backgroundImage: `url(${post.feature_image})`,
          }}
        ></div>
      )}
      <div className={cn(compact && 'w-full min-w-0', sticky && 'min-w-0 wrap-anywhere')}>
        <H1
          ref={titleRef}
          className={cn(
            '-ml-px max-w-[920px] indent-0',
            largeTitles
              ? 'text-[length:var(--large-title-size-sm)]! leading-[1.15]! font-title! tracking-[-0.025em]!'
              : '!text-xl md:leading-[1.2em]',
            compact && 'text-xl! leading-tight! text-pretty wrap-anywhere',
          )}
          data-header="header-title"
        >
          {post?.title}
        </H1>
        {publicationSummary && (
          <div
            className={cn(
              'mt-0.5 flex items-center justify-start leading-[1.65em] text-muted-foreground',
              compact && 'text-pretty',
            )}
          >
            {publicationSummary}
          </div>
        )}
        <PostAnalyticsEmailSendingStatus key={postId} />
        {compact && readerStatus && <div className="mt-1 text-sm">{readerStatus}</div>}
      </div>
    </div>
  );

  return (
    <>
      <header
        ref={headerRef}
        className={cn(
          sticky
            ? 'sticky top-0 z-40 -mx-(--page-gutter) mt-[calc(var(--large-title-space)-24px)] h-16 shrink-0 pt-6'
            : 'z-50 -mx-(--page-gutter)',
          largeTitles ? 'bg-background' : 'bg-white/70 backdrop-blur-md dark:bg-background',
        )}
      >
        <div
          className={cn(
            'relative flex min-h-[102px] w-full items-start justify-between gap-5 px-(--page-gutter) pb-0',
            largeTitles ? 'pt-(--large-title-space)!' : 'pt-[28px]!',
            compact && 'min-h-0 pt-5!',
            sticky && 'min-h-0 pt-0!',
          )}
          data-header="header"
        >
          <div
            className={cn('flex w-full flex-col', sticky ? 'min-w-0' : compact ? 'gap-4' : 'gap-6')}
          >
            <div
              className={cn(
                'flex w-full justify-between',
                compact || sticky
                  ? 'items-center gap-2'
                  : 'flex-col flex-wrap md:flex-row md:items-center',
              )}
            >
              <PageHeader.Breadcrumb>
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
                      <BreadcrumbPage className={condensed ? 'font-semibold' : undefined}>
                        {condensed ? post?.title : 'Post analytics'}
                      </BreadcrumbPage>
                    </BreadcrumbItem>
                  </BreadcrumbList>
                </Breadcrumb>
              </PageHeader.Breadcrumb>
              <div
                className={cn(
                  'flex items-center gap-2',
                  sticky ? 'shrink-0' : !compact && 'w-full md:w-auto',
                )}
              >
                {!compact && readerStatus && (
                  <div className="mr-3 flex grow items-center gap-2 md:grow-0">{readerStatus}</div>
                )}
                {!isPostLoading && (
                  <PageHeader.ActionGroup>
                    {moreActions}
                    {shareAction && (
                      <PageHeader.ActionGroup.Primary>{shareAction}</PageHeader.ActionGroup.Primary>
                    )}
                  </PageHeader.ActionGroup>
                )}
              </div>
            </div>
            {!sticky && summary}
          </div>
        </div>
      </header>
      {sticky && summary}
      <Navbar
        className={cn(
          'sticky transform-gpu flex-col items-start gap-y-0 border-none lg:flex-row lg:items-center',
          sticky
            ? 'top-16 z-40 -mx-(--page-gutter) shrink-0 bg-background px-(--page-gutter) pt-5 pb-4'
            : admin7Design
              ? 'top-0 z-50 bg-background py-4'
              : 'top-0 z-50 -mb-8 bg-white/70 py-8 backdrop-blur-md dark:bg-background',
          compact && 'pt-4',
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

export default PostAnalyticsHeader;
