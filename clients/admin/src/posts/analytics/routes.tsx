import { type RouteObject, lazyComponent } from '@tryghost/admin-x-framework';

// The `/posts/analytics/:postId` subtree. The shell (clients/admin/src/routes.tsx)
// mounts a node with `lazy: lazyPostAnalyticsRoot` and these children; the root
// lazy composes the provider around the screen so neither chunk loads before
// the route is visited. `lazy:` is preserved for per-view code-splitting.
export const lazyPostAnalyticsRoot = async () => {
  const [
    { default: PostAnalyticsProvider },
    { default: EmailSendingStatusProvider },
    { default: PostAnalytics },
  ] = await Promise.all([
    import('./providers/post-analytics-provider'),
    import('./email-sending-status/email-sending-status-provider'),
    import('./post-analytics'),
  ]);
  return {
    element: (
      <PostAnalyticsProvider>
        <EmailSendingStatusProvider>
          <PostAnalytics />
        </EmailSendingStatusProvider>
      </PostAnalyticsProvider>
    ),
  };
};

export const postAnalyticsRouteChildren: RouteObject[] = [
  // SHAPING PROTOTYPE ONLY: was import('./overview/overview'); swaps in an
  // exploration's Overview (see src/shaping/README.md)
  { path: '', lazy: lazyComponent(() => import('@/shaping/patterns/post-analytics-swap')) },
  { path: 'web', lazy: lazyComponent(() => import('./web/web')) },
  { path: 'growth', lazy: lazyComponent(() => import('./growth/growth')) },
  {
    path: 'newsletter',
    lazy: lazyComponent(() => import('./newsletter/newsletter')),
  },
];
