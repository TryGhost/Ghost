/**
 * Public surface of the posts domain, consumed by the admin shell
 * (clients/admin/src/routes.tsx). Everything else in this domain is internal.
 */
export { lazyPostAnalyticsRoot, postAnalyticsRouteChildren } from './analytics/routes';
export { POST_VIEW_PARAMS } from './list/post-view-params';
export { getPostListReturnUrl, getStickyPostFilterUrl } from './list/posts-sticky-filters';
export type { PostResource } from './list/post-resource';
export { useReorderPostViews } from './list/hooks/use-post-views';
export { PublishPhaseIcon } from './email-sending-status/publish-phase-icon';
export { POST_METRIC_ICONS } from './list/post-metric-icons';
export { PostMetricTooltip } from './list/components/post-metric-tooltip';
export type { PostMetricTooltipRow } from './list/post-metric-tooltips';

// Lazy route entries keep the posts and pages list chunks out of the shell
// while still exposing them through the domain boundary.
export const lazyPostsListRoute = () => import('./list/posts-route');
export const lazyPagesListRoute = () => import('./list/pages-route');

export const lazyPostDebugScreen = () => import('./debug/post-debug');
