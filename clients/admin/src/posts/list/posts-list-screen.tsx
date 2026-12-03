import { Box, Container, Stack, Text } from '@tryghost/shade/primitives';
import { LoadingIndicator } from '@tryghost/shade/components';
import { ListPage, usePageChrome } from '@tryghost/shade/page-templates';
import { LoadMoreButton, useScrollRestoration } from '@/shared/virtual-list';
import { cn, LucideIcon } from '@tryghost/shade/utils';
import { FilterBar, PageHeader, useMobileFilters } from '@tryghost/shade/patterns';
import { PostListRow } from './components/post-list-row';
import { usePresence, usePresenceEnabled } from '@/shared/presence/use-presence';
import { usePresenceByResource } from '@/shared/presence/use-presence-by-resource';
import { useFeatureFlag } from '@tryghost/admin-x-framework/hooks';
import { useVisibleResources } from '@/shared/presence/use-visible-resources';
import { PostsEmptyState } from './components/posts-empty-state';
import { PostsFilters } from './components/posts-filters';
import { ManagePostViewPopover } from './components/manage-post-view-popover';
import { POST_DEFAULT_VIEWS } from '@/layout/app-sidebar/post-sidebar-views';
import { PostsSortMenu } from './components/posts-sort-menu';
import { buildAllFilter, buildBucketFilter, getActiveBuckets } from './post-query-params';
import { canSavePostView, findActivePostView } from './post-views';

import { usePostViews } from './hooks/use-post-views';
import { getSettingValue, useBrowseSettings } from '@tryghost/admin-x-framework/api/settings';
import {
  hasAdminAccess,
  isAuthorOrContributor,
  isContributorUser,
} from '@tryghost/admin-x-framework/api/users';
import { usePostActions } from './hooks/use-post-actions';
import { usePostSelection } from './hooks/use-post-selection';
import { canCopyGiftLink } from '@/shared/gift-link';
import { PostCelebrationModal } from './components/post-celebration-modal';
import { useBrowseSite } from '@tryghost/admin-x-framework/api/site';
import { usePostPublishCelebration } from './hooks/use-post-publish-celebration';
import { AddTagModal } from './components/modals/add-tag-modal';
import { ChangeAccessModal } from './components/modals/change-access-modal';
import { ConfirmBulkActionModal } from './components/modals/confirm-bulk-action-modal';
import { usePostBulkActions, type BulkActionSnapshot } from './hooks/use-post-bulk-actions';
import type { BulkConfirmKey } from './post-bulk-modal-copy';
import type { PostContextMenuKey } from './post-context-menu-items';
import { getPostContextMenuItems } from './post-context-menu-items';
import {
  getPostSelectionCount,
  isPostSelected,
  isSinglePostSelected,
} from './post-selection-state';
import { type PostResource, getPostResourceCopy } from './post-resource';
import { useCurrentUser } from '@tryghost/admin-x-framework/api/current-user';
import { usePostsFilterState } from './hooks/use-posts-filter-state';
import { rememberStickyPostFilters } from './posts-sticky-filters';
import {
  lazy,
  startTransition,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useLocation } from '@tryghost/admin-x-framework';
import { isReturningFromScreen } from '@/layout/screen-transition';
import { useRevealOnMount } from '@/shared/use-reveal-on-mount';
import { usePostAnalyticsCounts } from './hooks/use-post-analytics-counts';
import { usePostsList } from './hooks/use-posts-list';
import { useNavigate as usePrototypeNavigate } from '@tryghost/admin-x-framework';
import { handOffPodcastFilter, PODCAST_FILTER_FIELD } from '@/podcasts/store';

/**
 * The posts and pages list screens. One implementation, two resources — see
 * `post-resource.ts`.
 */
/** The three that ask before acting. Feature and unfeature do not. */
const CONFIRMABLE_ACTIONS: PostContextMenuKey[] = ['delete', 'unpublish', 'unschedule'];

// Only needed once someone opens it, and it pulls in the gift-link API layer.
const GiftLinkModal = lazy(() => import('@/posts/analytics/modals/gift-link-modal'));

export function PostsListScreen({ resource }: { resource: PostResource }) {
  const copy = getPostResourceCopy(resource);
  const listRef = useRef<HTMLDivElement>(null);
  const { params, filters, order, setFilters, setOrder, hasFilters, clearFilters } =
    usePostsFilterState();
  const { data: currentUser } = useCurrentUser();
  const { data: settingsData } = useBrowseSettings();

  // THROWAWAY PROTOTYPE: the real list knows nothing of podcasts, so picking the
  // Podcast filter moves to the prototype's Episodes view with that choice.
  const prototypeNavigate = usePrototypeNavigate();
  const changeFilters: typeof setFilters = (next) => {
    const podcast = next.find((filter) => filter.field === PODCAST_FILTER_FIELD);
    if (podcast) {
      handOffPodcastFilter(podcast.values);
      void prototypeNavigate('/posts-episodes');
      return;
    }
    setFilters(next);
  };

  // Report the current filters so the sidebar and editor can return here.
  const location = useLocation();

  useEffect(() => {
    rememberStickyPostFilters(resource, location.search);
  }, [resource, location.search]);

  // Scheduled times read in the site's timezone, not the browser's.
  const timezone = getSettingValue<string>(settingsData?.settings, 'timezone') ?? undefined;
  const isContributor = Boolean(currentUser && isContributorUser(currentUser));
  // Owner or Administrator. Decides whether a row's trailing button offers
  // Analytics, and whether views can be saved.
  const isAdmin = Boolean(currentUser && hasAdminAccess(currentUser));

  const settings = settingsData?.settings ?? null;
  // Memoised because it is a prop of every row, and the rows are memoised:
  // rebuilding this object each render would defeat that and re-render the
  // whole list on every modifier keypress.
  const metricsSettings = useMemo(
    () => ({
      webAnalyticsEnabled: getSettingValue<boolean>(settings, 'web_analytics_enabled') === true,
      membersTrackSources: getSettingValue<boolean>(settings, 'members_track_sources') === true,
      emailTrackOpens: getSettingValue<boolean>(settings, 'email_track_opens') === true,
      emailTrackClicks: getSettingValue<boolean>(settings, 'email_track_clicks') === true,
      membersSignupAccess: getSettingValue<string>(settings, 'members_signup_access') ?? 'all',
      isMembersInviteOnly: getSettingValue<string>(settings, 'members_signup_access') === 'invite',
      isContributor,
    }),
    [settings, isContributor],
  );
  const paidMembersEnabled = getSettingValue<boolean>(settings, 'paid_members_enabled') === true;

  // The save/edit-view affordance: admins only, posts only, not while a
  // default view is active, and only with something actually filtered.
  const savedViews = usePostViews();
  // Posts only: the saved views are posts views, and matching is filter-only,
  // so on /pages this could otherwise resolve to a posts view.
  const activeView = resource === 'posts' ? findActivePostView(savedViews, params) : undefined;
  const isOnDefaultView = POST_DEFAULT_VIEWS.some((view) =>
    findActivePostView(
      [
        {
          ...view,
          route: 'posts',
        },
      ],
      params,
    ),
  );
  const canManageView = canSavePostView({
    isAdmin,
    resource,
    params,
    isDefaultView: isOnDefaultView,
  });

  // A sort alone makes the view saveable without opening the chip bar, so
  // the save-view control falls back to the top row when the bar is hidden.
  const showFilterBar = hasFilters;
  const showViewActionsInHeader = canManageView && !showFilterBar;
  // Under a large title the header draws its own separator (ListPage)
  const { largeTitles } = usePageChrome();

  // Authors and contributors only ever see their own posts, whatever the
  // `author` param says.
  const isRestrictedAuthor = Boolean(currentUser && isAuthorOrContributor(currentUser));
  const ownAuthorSlug = currentUser && isRestrictedAuthor ? currentUser.slug : null;

  const {
    items,
    isLoading: isListLoading,
    isError,
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
    totalItems,
  } = usePostsList({ resource, params, context: { ownAuthorSlug } });

  // Returning from the editor, the first frame is just the header and a spinner so
  // the screen transition doesn't wait on every row; they render right after.
  const [rowsReady, setRowsReady] = useState(() => !isReturningFromScreen());
  useEffect(() => {
    if (!rowsReady) {
      startTransition(() => setRowsReady(true));
    }
  }, [rowsReady]);
  const isLoading = isListLoading || !rowsReady;
  // Content that replaces the spinner fades in, so the reveal reads as the transition.
  const [mountedLoading] = useState(isLoading);
  const revealRef = useRevealOnMount<HTMLDivElement>(mountedLoading);

  useScrollRestoration({ parentRef: listRef, isLoading, resetOnNavigation: true });
  const presenceEnabled = usePresenceEnabled();
  const presenceResources = useVisibleResources(
    listRef,
    items.map((item) => ({ id: item.id, type: resource === 'pages' ? 'page' : 'post' })),
    presenceEnabled,
  );
  const presence = usePresence(presenceResources);
  const presenceForResource = usePresenceByResource(presence.active);
  const showPresence = useFeatureFlag('editorPresence');

  // Snapshotted when the menu item is picked: Radix closes the menu at once,
  // which clears a transient selection before the modal could read it.
  const [pendingBulkAction, setPendingBulkAction] = useState<{
    key: PostContextMenuKey;
    snapshot: BulkActionSnapshot;
  } | null>(null);

  // Selection is a bulk-edit affordance, and authors and contributors have no
  // bulk actions, so selection is disabled for them.
  const selection = usePostSelection({
    orderedIds: items.map((item) => item.id),
    // Bounds an inverted selection: after Cmd+A a bulk action sends this
    // filter rather than every id, so it covers rows never loaded.
    allFilter: buildAllFilter(params, { ownAuthorSlug }),
    enabled: Boolean(currentUser) && !isRestrictedAuthor,
    suspended: pendingBulkAction !== null,
  });

  // The menu describes the selection, not the row under the cursor: the
  // selected rows that are actually loaded.
  //
  // Depends on `selection.state` rather than `selection`, which is a fresh
  // object literal every render and would make this memo a no-op.
  // The buckets on screen, so a bulk edit only patches the lists it is about.
  const bucketFilters = useMemo(
    () =>
      getActiveBuckets(params).map((bucket) =>
        buildBucketFilter(bucket, params, { ownAuthorSlug }),
      ),
    [params, ownAuthorSlug],
  );

  const selectionState = selection.state;
  const menuPosts = useMemo(
    () => items.filter((item) => isPostSelected(selectionState, item.id)),
    [items, selectionState],
  );
  const membersEnabled = getSettingValue<string>(settings, 'members_signup_access') !== 'none';

  // Changes on every selection change; rows read it through a stable ref
  // below so their memo holds.
  const menuItems = useMemo(
    () =>
      getPostContextMenuItems({
        posts: menuPosts,
        resource,
        isAdmin,
        membersEnabled,
        // The gift link is filtered back in per row below, since it is the one
        // item that depends on *which* post rather than on the selection.
        canCopyGiftLink: true,
      }),
    [menuPosts, resource, isAdmin, membersEnabled],
  );

  // Gated on one *selected* post, not on "one loaded post". After Cmd+A on a
  // view with a single loaded row, everything is selected, and offering to
  // gift-link it would be wrong.
  const giftLinkPost = isSinglePostSelected(selectionState) ? menuPosts[0] : undefined;
  const menuGiftLinkPostId =
    giftLinkPost && canCopyGiftLink({ user: currentUser, post: giftLinkPost })
      ? giftLinkPost.id
      : null;
  // Opened from the context menu.
  const [giftLinkPostId, setGiftLinkPostId] = useState<string | null>(null);

  // The editor writes a localStorage key on publish and navigates here; this
  // reads it.
  const celebration = usePostPublishCelebration();
  const { data: siteData } = useBrowseSite();

  const bulkActions = usePostBulkActions({
    resource,
    onDeleted: () => {
      setPendingBulkAction(null);
      selection.clear();
    },
    onEdited: (remainingIds) => {
      setPendingBulkAction(null);
      // Not a full clear: the rows still on screen stay selected, so a
      // second action can follow the first.
      selection.keepOnly(remainingIds);
    },
  });
  const menuItemsRef = useRef(menuItems);
  const runPostActionRef = useRef<(key: PostContextMenuKey) => void | Promise<void>>(() => {});

  menuItemsRef.current = menuItems;

  const getMenuItems = useCallback(() => menuItemsRef.current, []);
  const stableRunPostAction = useCallback(
    (key: PostContextMenuKey) => runPostActionRef.current(key),
    [],
  );

  const runPostAction = usePostActions({
    resource,
    posts: menuPosts,
    onShareAsGift: setGiftLinkPostId,
    onBulkAction: (key, snapshot) => {
      // Feature and unfeature apply straight away with no confirmation,
      // because they are trivially reversible.
      if (key === 'feature' || key === 'unfeature') {
        void bulkActions.run(key, snapshot);
        return;
      }

      setPendingBulkAction({ key, snapshot });
    },
    selectionFilter: selection.filter,
    bucketFilters,
    isSingle: isSinglePostSelected(selectionState),
    inverted: selectionState.inverted,
    // The selection count, not the loaded-row count: after Cmd+A on a
    // 2,000-post site the toast has to say 2,000, not the 30 in memory.
    count: getPostSelectionCount(selectionState, totalItems),
  });

  runPostActionRef.current = runPostAction;

  const mobileFilters = useMobileFilters();
  const [filterBarContainer, setFilterBarContainer] = useState<HTMLDivElement | null>(null);
  const { visitorCounts, memberCounts } = usePostAnalyticsCounts({
    items,
    webAnalyticsEnabled: metricsSettings.webAnalyticsEnabled,
    membersTrackSources: metricsSettings.membersTrackSources,
  });

  return (
    <Box ref={listRef} className="size-full">
      <Container className="relative flex h-full flex-col" size="page">
        <ListPage data-testid={`${resource}-page`}>
          <ListPage.Header className="in-data-[admin7-mobile=true]:max-sm:pt-5!">
            <PageHeader blurredBackground={false} sticky={false}>
              <PageHeader.Left>
                <PageHeader.Title>{copy.title}</PageHeader.Title>
              </PageHeader.Left>
              {/* Sort and the primary button live in the top row,
                                as on the members list. The filter trigger joins
                                them only while there is nothing to show — once
                                there is, it moves down into a full-width row,
                                because chips need the width and would otherwise
                                crowd the title. */}
              <PageHeader.Actions>
                <PageHeader.ActionGroup>
                  {(!showFilterBar || mobileFilters) && (
                    <PostsFilters
                      barContainer={filterBarContainer}
                      currentUser={currentUser}
                      filters={filters}
                      iconOnly={true}
                      params={params}
                      resource={resource}
                      viewActions={
                        mobileFilters && canManageView ? (
                          <ManagePostViewPopover
                            activeView={activeView}
                            params={params}
                            resource={resource}
                          />
                        ) : undefined
                      }
                      onFiltersChange={changeFilters}
                    />
                  )}
                  <PostsSortMenu order={order} onOrderChange={setOrder} />
                  {showViewActionsInHeader && (
                    <ManagePostViewPopover
                      activeView={activeView}
                      params={params}
                      resource={resource}
                      inHeader
                    />
                  )}
                  <PageHeader.ActionGroup.Primary>
                    <PageHeader.Action
                      className="in-data-[admin7-mobile=true]:max-sm:w-(--control-height) in-data-[admin7-mobile=true]:max-sm:px-0"
                      label={copy.newLabel}
                      asChild
                      primary
                    >
                      <a aria-label={copy.newLabel} className="font-bold" href={copy.newHref}>
                        <LucideIcon.Plus className="size-4" />
                        <span className="hidden sm:inline">{copy.newLabel}</span>
                      </a>
                    </PageHeader.Action>
                  </PageHeader.ActionGroup.Primary>
                </PageHeader.ActionGroup>
              </PageHeader.Actions>
            </PageHeader>
            {mobileFilters && showFilterBar && <div ref={setFilterBarContainer} />}
            {showFilterBar && !mobileFilters && (
              <FilterBar>
                <PostsFilters
                  currentUser={currentUser}
                  filters={filters}
                  params={params}
                  resource={resource}
                  viewActions={
                    canManageView && (
                      <ManagePostViewPopover
                        activeView={activeView}
                        params={params}
                        resource={resource}
                      />
                    )
                  }
                  onFiltersChange={changeFilters}
                />
              </FilterBar>
            )}
          </ListPage.Header>
          <ListPage.Body>
            {isLoading ? (
              <Stack align="center" className="delayed-fade-in flex-1" justify="center">
                <LoadingIndicator size="lg" />
              </Stack>
            ) : isError ? (
              <Stack align="center" className="flex-1" justify="center">
                <Text tone="secondary">Error loading {copy.title.toLowerCase()}</Text>
              </Stack>
            ) : items.length === 0 ? (
              <Stack ref={revealRef} align="center" className="flex-1" justify="center">
                <PostsEmptyState
                  hasFilters={hasFilters}
                  resource={resource}
                  onClearFilters={clearFilters}
                />
              </Stack>
            ) : (
              // Testids are shared with the e2e page objects.
              <Stack ref={revealRef} gap="md">
                <ul
                  // Held modifier: children take no pointer
                  // events, so clicks land on the row and not
                  // the anchor inside it. `data-ignore-select`
                  // opts back out. Border here, not on the
                  // header: the header is full-bleed and a
                  // border there runs wider than the rows.
                  // Not under a large title, whose header has
                  // its own separator.
                  className={cn(
                    'in-data-[admin7-mobile=true]:max-lg:border-t-0',
                    !largeTitles && 'border-t border-border-default',
                    selection.modifierHeld && [
                      'cursor-default',
                      '[&_li_*]:pointer-events-none [&_li_*]:cursor-default',
                      '[&_li_[data-ignore-select]]:pointer-events-auto',
                      '[&_li_[data-ignore-select]]:cursor-pointer',
                    ],
                  )}
                  data-ctrl={selection.modifierHeld ? 'true' : undefined}
                  // "All rows selected" and "inverted" look
                  // identical on a loaded page; tests need to
                  // tell them apart.
                  data-selection={selection.state.inverted ? 'inverted' : undefined}
                  data-testid="posts-list"
                >
                  {items.map((item) => (
                    <PostListRow
                      key={item.id}
                      getMenuItems={getMenuItems}
                      hasAdminAccess={isAdmin}
                      isContributor={isContributor}
                      isSelected={selection.isSelected(item.id)}
                      memberCounts={memberCounts}
                      menuEnabled={selection.enabled}
                      menuOnAction={stableRunPostAction}
                      menuOnOpenChange={selection.getContextMenuOpenHandler(item.id)}
                      metricsSettings={metricsSettings}
                      paidMembersEnabled={paidMembersEnabled}
                      post={item}
                      presenceActive={showPresence ? presenceForResource(item.id) : undefined}
                      resource={resource}
                      showGiftLink={menuGiftLinkPostId === item.id}
                      timezone={timezone}
                      visitorCounts={visitorCounts}
                      onSelectClick={selection.onRowClick}
                      onSelectMouseDown={selection.onRowMouseDown}
                    />
                  ))}
                </ul>
                {hasNextPage && (
                  <LoadMoreButton isLoading={isFetchingNextPage} onClick={fetchNextPage} />
                )}
              </Stack>
            )}
          </ListPage.Body>
        </ListPage>
        {pendingBulkAction && CONFIRMABLE_ACTIONS.includes(pendingBulkAction.key) && (
          <ConfirmBulkActionModal
            action={pendingBulkAction.key as BulkConfirmKey}
            count={pendingBulkAction.snapshot.count}
            isRunning={bulkActions.isRunning}
            isSingle={pendingBulkAction.snapshot.isSingle}
            resource={resource}
            title={pendingBulkAction.snapshot.posts[0]?.title}
            onCancel={() => {
              setPendingBulkAction(null);
            }}
            onConfirm={() => {
              void bulkActions.run(pendingBulkAction.key, pendingBulkAction.snapshot);
            }}
          />
        )}
        {pendingBulkAction?.key === 'add-tag' && (
          <AddTagModal
            isRunning={bulkActions.isRunning}
            onCancel={() => {
              setPendingBulkAction(null);
            }}
            onConfirm={(tags) => {
              void bulkActions.runWithPayload('add-tag', pendingBulkAction.snapshot, { tags });
            }}
          />
        )}
        {pendingBulkAction?.key === 'change-access' && (
          <ChangeAccessModal
            count={pendingBulkAction.snapshot.count}
            currentTiers={
              pendingBulkAction.snapshot.posts[0]?.tiers as { id: string }[] | undefined
            }
            currentVisibility={pendingBulkAction.snapshot.posts[0]?.visibility}
            isRunning={bulkActions.isRunning}
            isSingle={pendingBulkAction.snapshot.isSingle}
            resource={resource}
            onCancel={() => {
              setPendingBulkAction(null);
            }}
            onConfirm={(access) => {
              void bulkActions.runWithPayload('change-access', pendingBulkAction.snapshot, access);
            }}
          />
        )}
        {celebration.celebration && celebration.post && (
          <PostCelebrationModal
            post={celebration.post}
            postCount={celebration.postCount}
            siteIcon={siteData?.site.icon}
            siteTitle={siteData?.site.title ?? ''}
            type={celebration.celebration.type}
            wasPublished={celebration.celebration.wasPublished}
            onClose={celebration.dismiss}
          />
        )}
        {giftLinkPostId && (
          <Suspense fallback={null}>
            <GiftLinkModal
              postId={giftLinkPostId}
              resource={resource}
              source="context-menu"
              open
              onOpenChange={(open) => {
                if (!open) {
                  setGiftLinkPostId(null);
                }
              }}
            />
          </Suspense>
        )}
      </Container>
    </Box>
  );
}
