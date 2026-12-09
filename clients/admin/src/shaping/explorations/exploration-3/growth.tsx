import '@/shaping/explorations/exploration-3/base/web-traffic.css';
import './web-traffic.css';
import DateRangeSelect from '@/analytics/views/stats/components/date-range-select';
import GrowthKPIs from '@/analytics/views/stats/growth/components/growth-kpis';
import GrowthTopContent from './growth-top-content';
import NewSubscribersCadence from '@/analytics/views/stats/growth/components/new-subscribers-cadence';
import PaidMembersChangeChart from '@/analytics/views/stats/growth/components/paid-subscription-change-chart';
import React, { useState } from 'react';
import StatsHeader from '@/analytics/views/stats/layout/stats-header';
import StatsLayout from '@/analytics/views/stats/layout/stats-layout';
import StatsView from '@/analytics/views/stats/layout/stats-view';
import { Card, CardContent, NavbarActions } from '@tryghost/shade/components';
import { usePaidMembersEnabled } from '@tryghost/admin-x-framework/api/settings';
import { useAnalytics } from '@/analytics/providers/analytics-context';
import { useGrowthStats } from '@/analytics/hooks/use-growth-stats';
import { useSearchParams } from '@tryghost/admin-x-framework';

// EXPLORATION ONLY — never merge (see src/shaping/README.md).
//
// Exploration 3's Growth: the real screen (copied from analytics/views/
// stats/growth/growth.tsx) in its Web traffic's member detail styles
// (web-traffic.tsx and .css). The paid charts and the top content become
// sections of their own, out of their outlined cards: each titled in the
// 21px section-heading over a hairline, 72px between sections, with labels
// in stat-label's 13px secondary text. The two paid charts sit in member
// detail's columns: the change chart fills the space, the subscription
// breakdown in a 320px column on the right. The top content table is a list
// as the other tabs' (growth-top-content.tsx).

const Growth: React.FC = () => {
  const { range } = useAnalytics();
  const [searchParams] = useSearchParams();
  const paidMembersEnabled = usePaidMembersEnabled();

  // Get the initial tab from URL search parameters
  const initialTab = searchParams.get('tab') || 'total-members';

  // Track current KPI tab to conditionally show paid member charts
  const [currentKpiTab, setCurrentKpiTab] = useState(initialTab);

  // Sync currentKpiTab with URL changes (one-way: URL -> state only), while
  // rendering rather than in an effect
  const [syncedTab, setSyncedTab] = useState(initialTab);
  if (initialTab !== syncedTab) {
    setSyncedTab(initialTab);
    setCurrentKpiTab(initialTab);
  }

  // Get stats from custom hook once
  const {
    isLoading,
    chartData,
    dateFrom,
    memberChangeData,
    totals,
    currencySymbol,
    subscriptionData,
  } = useGrowthStats(range);

  const isPageLoading = isLoading;

  return (
    <StatsLayout>
      <StatsHeader>
        <NavbarActions>
          <DateRangeSelect />
        </NavbarActions>
      </StatsHeader>
      <StatsView
        data={isPageLoading ? undefined : chartData}
        isLoading={false}
        loadingComponent={<></>}
      >
        <div className="exploration-3-web flex flex-col gap-18 [--text-section-heading:var(--text-section-heading-lg)]">
          <Card data-testid="total-members-card">
            <CardContent>
              <GrowthKPIs
                chartData={chartData}
                currencySymbol={currencySymbol}
                initialTab={initialTab}
                isLoading={isPageLoading}
                totals={totals}
                onTabChange={setCurrentKpiTab}
              />
            </CardContent>
          </Card>
          {paidMembersEnabled && currentKpiTab === 'paid-members' && (
            <div className="web-open-layout exploration-3-web flex flex-col gap-18 lg:flex-row lg:gap-0">
              <div className="min-w-0 lg:flex-1 lg:border-r lg:border-border lg:pr-10">
                <PaidMembersChangeChart
                  dateFrom={dateFrom}
                  isLoading={isPageLoading}
                  memberData={memberChangeData}
                  range={range}
                  subscriptionData={subscriptionData}
                />
              </div>
              {/* 360px: the 320px column plus its 40px left of the hairline */}
              <div className="min-w-0 shrink-0 lg:w-90 lg:pl-10">
                <NewSubscribersCadence isLoading={isPageLoading} range={range} />
              </div>
            </div>
          )}
          {/* A list as the other tabs' (growth-top-content.tsx) */}
          <div className="web-open-layout exploration-3-web">
            <GrowthTopContent currencySymbol={currencySymbol} isLoading={isLoading} range={range} />
          </div>
        </div>
      </StatsView>
    </StatsLayout>
  );
};

export default Growth;
