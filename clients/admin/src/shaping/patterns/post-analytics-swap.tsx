import React, { Suspense, lazy } from 'react';
import { EXPLORATIONS, type PostAnalyticsTab } from '@/shaping/explorations';
import { useView } from '@/shaping/view';

// SHAPING PROTOTYPE ONLY — never merge (see src/shaping/README.md).
//
// The swap points for a post's analytics screens (/posts/analytics/:id and
// its web, growth and newsletter tabs): an exploration's version of the
// screen, if it has one; otherwise the real screen. The /analytics screens
// swap in patterns-swap.tsx instead.

const REAL_SCREENS: Record<PostAnalyticsTab | 'overview', React.LazyExoticComponent<React.FC>> = {
  overview: lazy(() => import('@/posts/analytics/overview/overview')),
  web: lazy(() => import('@/posts/analytics/web/web')),
  growth: lazy(() => import('@/posts/analytics/growth/growth')),
  newsletter: lazy(() => import('@/posts/analytics/newsletter/newsletter')),
};

const ScreenSwap: React.FC<{ tab: PostAnalyticsTab | 'overview' }> = ({ tab }) => {
  const view = useView();
  const exploration = EXPLORATIONS.find((item) => item.id === view);
  const Screen =
    (tab === 'overview'
      ? exploration?.postAnalyticsOverview
      : exploration?.postAnalyticsScreens?.[tab]) ?? REAL_SCREENS[tab];
  return (
    <Suspense fallback={null}>
      <Screen />
    </Suspense>
  );
};

export const PostWebSwap: React.FC = () => <ScreenSwap tab="web" />;
export const PostGrowthSwap: React.FC = () => <ScreenSwap tab="growth" />;
export const PostNewsletterSwap: React.FC = () => <ScreenSwap tab="newsletter" />;

const PostAnalyticsSwap: React.FC = () => <ScreenSwap tab="overview" />;

export default PostAnalyticsSwap;
