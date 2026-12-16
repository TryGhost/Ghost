import GrowthSources from './components/growth-sources';
import KpiCard, {
  KpiCardContent,
  KpiCardLabel,
  KpiCardMoreButton,
  KpiCardValue,
  PostKpi,
} from '@/posts/analytics/components/kpi-card';
import PostAnalyticsContent from '@/posts/analytics/components/post-analytics-content';
import PostAnalyticsHeader from '@/posts/analytics/components/post-analytics-header';
import React from 'react';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Separator,
  Skeleton,
  SkeletonTable,
} from '@tryghost/shade/components';
import { LucideIcon, formatNumber } from '@tryghost/shade/utils';
import { buildMembersUrl } from '@/members/api';
import { centsToDollars } from '@/shared/analytics/chart-helpers';
import { TrafficSectionHeader } from '@/shared/analytics/visitor-table';
import { useFeatureFlag } from '@tryghost/admin-x-framework/hooks';
import { useAnalyticsData } from '@/shared/analytics/use-analytics-data';
import { useNavigate, useParams } from '@tryghost/admin-x-framework';
import { usePaidMembersEnabled } from '@tryghost/admin-x-framework/api/settings';
import { usePostReferrers } from '@/posts/analytics/hooks/use-post-referrers';

const Growth: React.FC = () => {
  const admin7Design = useFeatureFlag('admin7Design');
  const { site } = useAnalyticsData();
  const { postId } = useParams();
  const {
    stats: postReferrers,
    totals,
    isLoading,
    currencySymbol,
  } = usePostReferrers(postId || '');
  const paidMembersEnabled = usePaidMembersEnabled();
  const navigate = useNavigate();
  const navigateToMembers = (filter: string) => navigate(buildMembersUrl({ filter }));

  // Get site URL and icon for source favicons
  const siteUrl = site.url;
  const siteIcon = site.icon;

  if (admin7Design) {
    return (
      <>
        <PostAnalyticsHeader currentTab="Growth" />
        <PostAnalyticsContent>
          <div
            className={
              paidMembersEnabled
                ? 'grid gap-5 @[520px]/stats:grid-cols-3 @[900px]/stats:gap-8'
                : undefined
            }
            data-testid="members-card"
          >
            {isLoading ? (
              Array.from({ length: paidMembersEnabled ? 3 : 1 }, (_, index) => (
                <Skeleton key={index} className="h-16" />
              ))
            ) : (
              <>
                <PostKpi
                  label="Free members"
                  value={formatNumber(totals?.free_members || 0)}
                  onViewMembers={() =>
                    navigateToMembers(`signup:'${postId}'+conversion:-'${postId}'`)
                  }
                />
                {paidMembersEnabled && (
                  <>
                    <PostKpi
                      label="Paid members"
                      value={formatNumber(totals?.paid_members || 0)}
                      onViewMembers={() => navigateToMembers(`conversion:'${postId}'`)}
                    />
                    <PostKpi
                      label="MRR"
                      value={`+${currencySymbol}${centsToDollars(totals?.mrr || 0)}`}
                    />
                  </>
                )}
              </>
            )}
          </div>
          {isLoading ? (
            <section>
              <TrafficSectionHeader title="Top sources" />
              <SkeletonTable className="pt-6" />
            </section>
          ) : (
            <GrowthSources
              currencySymbol={currencySymbol}
              data={postReferrers}
              mode="growth"
              siteIcon={siteIcon}
              siteUrl={siteUrl}
            />
          )}
        </PostAnalyticsContent>
      </>
    );
  }

  let containerClass = 'flex flex-col items-stretch gap-6 analytics-phone:gap-4';
  let cardClass = '';
  if (!paidMembersEnabled) {
    containerClass = 'grid grid-cols-1 border rounded-md';
    cardClass = 'border-none hover:shadow-none';
  }

  return (
    <>
      <PostAnalyticsHeader currentTab="Growth" />
      <PostAnalyticsContent>
        {isLoading ? (
          <div className={containerClass}>
            <Card className={cardClass}>
              <CardContent className="grid grid-cols-3 p-0">
                {Array.from({ length: 3 }, (_, i) => (
                  <div
                    key={i}
                    className="h-[98px] gap-1 border-r px-6 py-5 last:border-r-0 analytics-phone:px-4"
                  >
                    <Skeleton className="w-2/3" />
                    <Skeleton className="h-7 w-12" />
                  </div>
                ))}
              </CardContent>
            </Card>
            <Card className={cardClass}>
              <CardHeader className="analytics-phone:p-4">
                <CardTitle>Top sources</CardTitle>
                <CardDescription>Where did your growth come from?</CardDescription>
              </CardHeader>
              <CardContent className="analytics-phone:px-4 analytics-phone:pb-4">
                <Separator />
                <SkeletonTable className="pt-6" />
              </CardContent>
            </Card>
          </div>
        ) : (
          <div className={containerClass}>
            <Card className={cardClass} data-testid="members-card">
              <CardHeader className="hidden">
                <CardTitle>Newsletters</CardTitle>
                <CardDescription>How did this post perform</CardDescription>
              </CardHeader>
              <CardContent className="p-0">
                <div
                  className={`flex flex-col md:grid md:items-stretch ${paidMembersEnabled ? 'md:grid-cols-3' : 'md:grid-cols-1'}`}
                >
                  <KpiCard className="grow analytics-phone:border-r-0 analytics-phone:p-4">
                    <KpiCardMoreButton
                      onClick={() => {
                        navigateToMembers(`signup:'${postId}'+conversion:-'${postId}'`);
                      }}
                    >
                      View members &rarr;
                    </KpiCardMoreButton>
                    <KpiCardLabel
                      onClick={() => {
                        navigateToMembers(`signup:'${postId}'+conversion:-'${postId}'`);
                      }}
                    >
                      <LucideIcon.User strokeWidth={1.5} />
                      Free members
                    </KpiCardLabel>
                    <KpiCardContent>
                      <KpiCardValue>{formatNumber(totals?.free_members || 0)}</KpiCardValue>
                    </KpiCardContent>
                  </KpiCard>
                  {paidMembersEnabled && (
                    <>
                      <KpiCard className="grow analytics-phone:border-r-0 analytics-phone:p-4">
                        <KpiCardMoreButton
                          onClick={() => {
                            navigateToMembers(`conversion:'${postId}'`);
                          }}
                        >
                          View members &rarr;
                        </KpiCardMoreButton>
                        <KpiCardLabel
                          onClick={() => {
                            navigateToMembers(`conversion:'${postId}'`);
                          }}
                        >
                          <LucideIcon.WalletCards strokeWidth={1.5} />
                          Paid members
                        </KpiCardLabel>
                        <KpiCardContent>
                          <KpiCardValue>{formatNumber(totals?.paid_members || 0)}</KpiCardValue>
                        </KpiCardContent>
                      </KpiCard>
                      <KpiCard className="grow analytics-phone:border-r-0 analytics-phone:p-4">
                        <KpiCardLabel>
                          <LucideIcon.Coins strokeWidth={1.5} />
                          MRR
                        </KpiCardLabel>
                        <KpiCardContent>
                          <KpiCardValue>
                            +{currencySymbol}
                            {centsToDollars(totals?.mrr || 0)}
                          </KpiCardValue>
                        </KpiCardContent>
                      </KpiCard>
                    </>
                  )}
                </div>
              </CardContent>
            </Card>
            {!paidMembersEnabled && <Separator />}
            <GrowthSources
              className={cardClass}
              data={postReferrers}
              mode="growth"
              siteIcon={siteIcon}
              siteUrl={siteUrl}
            />
          </div>
        )}
      </PostAnalyticsContent>
    </>
  );
};

export default Growth;
