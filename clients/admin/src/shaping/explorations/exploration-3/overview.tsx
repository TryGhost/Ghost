import './overview.css';
import HelpBanner from './help-banner';
import React from 'react';
import RecentPosts from './recent-posts';
import { OverviewExploration } from '@/shaping/explorations/exploration-3/base/overview';

// EXPLORATION ONLY — never merge (see src/shaping/README.md).
//
// Exploration 3's Overview: Exploration 1's, with Recent posts (recent-posts.tsx)
// in place of Top posts beside the latest post, the help banner simplified
// (help-banner.tsx), and its labels and spacing as the other tabs'
// (overview.css).

const OverviewExploration3: React.FC = () => (
  <OverviewExploration helpSection={<HelpBanner />} postsSection={<RecentPosts />} />
);

export default OverviewExploration3;
