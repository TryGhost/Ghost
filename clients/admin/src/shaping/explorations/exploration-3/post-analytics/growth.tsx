import '@/shaping/explorations/exploration-3/base/web-traffic.css';
import '@/shaping/explorations/exploration-3/web-traffic.css';
import DisabledSourcesIndicator from '@/shared/analytics/disabled-sources-indicator';
import PostAnalyticsContent from '@/posts/analytics/components/post-analytics-content';
import PostAnalyticsHeader from '@/posts/analytics/components/post-analytics-header';
import React, { useMemo } from 'react';
import SourceIcon from '@/shared/analytics/source-icon';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  DataList,
  DataListBody,
  DataListItemContent,
  DataListRow,
  EmptyIndicator,
  Skeleton,
  SkeletonTable,
} from '@tryghost/shade/components';
import { LucideIcon, cn, formatNumber } from '@tryghost/shade/utils';
import { STATS_DEFAULT_SOURCE_ICON_URL } from '@/shared/analytics/constants';
import { buildMembersUrl } from '@/members/api';
import { centsToDollars } from '@/shared/analytics/chart-helpers';
import { processSources, useNavigate, useParams } from '@tryghost/admin-x-framework';
import { useAnalyticsData } from '@/shared/analytics/use-analytics-data';
import {
  useMembersTrackSources,
  usePaidMembersEnabled,
} from '@tryghost/admin-x-framework/api/settings';
import { usePostReferrers } from '@/posts/analytics/hooks/use-post-referrers';
import { LinkedStat } from './section';

// EXPLORATION ONLY — never merge (see src/shaping/README.md).
//
// Exploration 3's post Growth: the real tab's data (posts/analytics/growth/
// growth.tsx) in Exploration 3's styles, out of its cards. The three numbers
// as the Analytics Overview's stat cards (member detail's 13px stat-label
// over a 32px number; the label opens those members, a right arrow rising
// after it on hover), then Sources as a list like the Analytics Growth
// tab's (../growth-top-content.tsx): the 21px section heading over a
// hairline, its column labels in the title row, one line per source.

const COLUMN = 'w-[112px] shrink-0 text-right';

const PostGrowth: React.FC = () => {
  const { site } = useAnalyticsData();
  const { postId } = useParams();
  const { stats, totals, isLoading, currencySymbol } = usePostReferrers(postId || '');
  const paidMembersEnabled = usePaidMembersEnabled();
  const membersTrackSources = useMembersTrackSources();
  const navigate = useNavigate();
  const navigateToMembers = (filter: string) => navigate(buildMembersUrl({ filter }));

  const sources = useMemo(
    () =>
      processSources({
        data: stats,
        mode: 'growth',
        siteUrl: site.url,
        siteIcon: site.icon,
        defaultSourceIconUrl: STATS_DEFAULT_SOURCE_ICON_URL,
      }),
    [stats, site.url, site.icon],
  );

  const columns = paidMembersEnabled
    ? ['Free members', 'Paid members', 'MRR impact']
    : ['Free members'];
  const plus = (value: number) => `${value > 0 ? '+' : ''}${formatNumber(value)}`;

  return (
    <>
      <PostAnalyticsHeader currentTab="Growth" />
      <PostAnalyticsContent className="pt-11">
        <div className="flex flex-col gap-18 [--text-section-heading:var(--text-section-heading-lg)]">
          {/* The numbers on the stat cards' thirds, 40px apart */}
          <div
            className={cn('grid grid-cols-1 gap-10', paidMembersEnabled && 'md:grid-cols-3')}
            data-testid="members-card"
          >
            {isLoading ? (
              Array.from({ length: paidMembersEnabled ? 3 : 1 }, (_, i) => (
                <div key={i} className="flex flex-col gap-2">
                  <Skeleton className="w-24" />
                  <Skeleton className="h-8 w-16" />
                </div>
              ))
            ) : (
              <>
                <LinkedStat
                  label="Free members"
                  value={formatNumber(totals?.free_members || 0)}
                  onClick={() => navigateToMembers(`signup:'${postId}'+conversion:-'${postId}'`)}
                />
                {paidMembersEnabled && (
                  <>
                    <LinkedStat
                      label="Paid members"
                      value={formatNumber(totals?.paid_members || 0)}
                      onClick={() => navigateToMembers(`conversion:'${postId}'`)}
                    />
                    <LinkedStat
                      label="MRR"
                      value={`+${currencySymbol}${formatNumber(centsToDollars(totals?.mrr || 0))}`}
                    />
                  </>
                )}
              </>
            )}
          </div>

          <div className="web-open-layout exploration-3-web">
            <Card className="group/datalist" data-testid="top-sources-card">
              <div className="flex items-center justify-between gap-6 px-6 pt-6 pb-5">
                <CardHeader className="p-0">
                  <CardTitle>Sources</CardTitle>
                </CardHeader>
                <div className="flex shrink-0 items-center gap-2">
                  {columns.map((label) => (
                    <span key={label} className={cn('column-label', COLUMN)}>
                      {label}
                    </span>
                  ))}
                </div>
              </div>
              <CardContent className="overflow-hidden">
                {!membersTrackSources ? (
                  <div className="py-12">
                    <DisabledSourcesIndicator />
                  </div>
                ) : isLoading ? (
                  <SkeletonTable className="mt-3" />
                ) : sources.length > 0 ? (
                  <DataList>
                    <DataListBody>
                      {sources.map((row) => (
                        <DataListRow key={row.source} className="group/row">
                          <DataListItemContent className="max-w-none min-w-0 flex-1">
                            <div className="flex items-center gap-2 overflow-hidden">
                              <SourceIcon
                                defaultSourceIconUrl={STATS_DEFAULT_SOURCE_ICON_URL}
                                displayName={row.displayName}
                                iconSrc={row.iconSrc}
                              />
                              <span className="truncate">{row.displayName}</span>
                            </div>
                          </DataListItemContent>
                          <div className="z-10 flex shrink-0 items-center gap-2 font-mono text-md">
                            <span className={COLUMN}>{plus(row.free_members || 0)}</span>
                            {paidMembersEnabled && (
                              <>
                                <span className={COLUMN}>{plus(row.paid_members || 0)}</span>
                                <span className={COLUMN}>
                                  {(row.mrr || 0) > 0 && '+'}
                                  {currencySymbol}
                                  {formatNumber(centsToDollars(row.mrr || 0))}
                                </span>
                              </>
                            )}
                          </div>
                        </DataListRow>
                      ))}
                    </DataListBody>
                  </DataList>
                ) : (
                  <EmptyIndicator
                    className="w-full py-20"
                    description="Once someone signs up on this post, sources will show here"
                    title="No sources yet"
                  >
                    <LucideIcon.UserPlus strokeWidth={1.5} />
                  </EmptyIndicator>
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      </PostAnalyticsContent>
    </>
  );
};

export default PostGrowth;
