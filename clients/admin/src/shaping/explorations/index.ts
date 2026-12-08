import React, { lazy } from 'react';
// Each exploration's screen-wide CSS, scoped to its view by
// [data-shaping-view] on <html>, so it can restyle any screen
import './exploration-3/base/exploration.css';

// SHAPING PROTOTYPE ONLY — never merge (see src/shaping/README.md).
//
// Explorations: loose, undecided directions, each one a View in the prototype
// menu. An exploration is Planned with some screens swapped for its own
// versions, keyed by route path (without the trailing slash). It can swap one
// screen or several, and its code can do whatever it needs: none of it ships.
//
// To add one: a folder explorations/exploration-<n>/ and an entry below.
// When a direction gets the go-ahead, it's rebuilt in release shape
// (Planned) and its folder and entry are deleted.

// A post's analytics tabs, past its Overview
export type PostAnalyticsTab = 'web' | 'growth' | 'newsletter';

export interface Exploration {
  id: string;
  label: string;
  // One line for the menu: what's different
  description: string;
  screens: Record<string, React.LazyExoticComponent<React.FC>>;
  // Its version of a post's analytics Overview (/posts/analytics/:id), which
  // sits outside /analytics, so it has its own swap point
  // (patterns/post-analytics-swap.tsx)
  postAnalyticsOverview?: React.LazyExoticComponent<React.FC>;
  // Its versions of a post's other analytics tabs, swapped the same way
  postAnalyticsScreens?: Partial<Record<PostAnalyticsTab, React.LazyExoticComponent<React.FC>>>;
  // Its version of the post analytics header, on every post analytics tab
  // (posts/analytics/components/post-analytics-header.tsx picks it)
  postAnalyticsHeader?: React.LazyExoticComponent<
    React.FC<{ currentTab?: string; children?: React.ReactNode }>
  >;
  // The exploration this one builds on: it reuses that one's screens and its
  // screen-wide CSS applies here too (data-shaping-family), so a variant
  // only adds what's different
  extends?: string;
}

// Explorations 1, 2 and 4 are gone (branch zach-analytics-proto-all-explorations
// keeps them); the parts of Exploration 1 that Exploration 3 was built on are
// in exploration-3/base/
export const EXPLORATIONS: Exploration[] = [
  {
    id: 'exploration-3',
    label: 'Exploration 3',
    description:
      'Open layouts across Analytics, with Top posts and the latest post on Overview, and post analytics laid out like member detail.',
    screens: {
      '/analytics': lazy(() => import('./exploration-3/overview')),
      '/analytics/web': lazy(() => import('./exploration-3/web-traffic')),
      '/analytics/newsletters': lazy(() => import('./exploration-3/newsletters')),
      '/analytics/growth': lazy(() => import('./exploration-3/growth')),
    },
    postAnalyticsOverview: lazy(() => import('./exploration-3/post-analytics/overview')),
    postAnalyticsScreens: {
      web: lazy(() => import('./exploration-3/post-analytics/web')),
      growth: lazy(() => import('./exploration-3/post-analytics/growth')),
      newsletter: lazy(() => import('./exploration-3/post-analytics/newsletter')),
    },
    postAnalyticsHeader: lazy(() => import('./exploration-3/post-analytics/header')),
  },
];
