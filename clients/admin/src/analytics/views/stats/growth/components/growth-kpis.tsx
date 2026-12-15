import React, { useEffect, useMemo, useState } from 'react';
import { Separator } from '@tryghost/shade/components';
import { StatsKpiTabs, StatsAreaChart } from '@/analytics/views/stats/components/stats-kpi-tabs';
import { type GhAreaChartDataItem } from '@tryghost/shade/patterns';
import { type DiffDirection } from '@/analytics/hooks/use-growth-stats';
import { STATS_RANGES } from '@/shared/analytics/constants';
import { formatNumber, formatDisplayDateWithRange } from '@tryghost/shade/utils';
import {
  getEffectiveChartRange,
  sanitizeChartData,
  centsToDollars,
} from '@/shared/analytics/chart-helpers';
import { usePaidMembersEnabled } from '@tryghost/admin-x-framework/api/settings';
import { useAnalytics } from '@/analytics/providers/analytics-context';
import { useNavigate, useSearchParams } from '@tryghost/admin-x-framework';

type ChartDataItem = {
  date: string;
  value: number;
  free: number;
  paid: number;
  comped: number;
  gift: number;
  mrr: number;
  paid_subscribed?: number;
  paid_canceled?: number;
  formattedValue: string;
  label?: string;
};

type Totals = {
  totalMembers: number;
  freeMembers: number;
  paidMembers: number;
  mrr: number;
  percentChanges: {
    total: string;
    free: string;
    paid: string;
    mrr: string;
  };
  directions: {
    total: DiffDirection;
    free: DiffDirection;
    paid: DiffDirection;
    mrr: DiffDirection;
  };
};

type KpiTab = 'total-members' | 'free-members' | 'paid-members' | 'mrr';

const isValidTab = (tab: string | null | undefined): tab is KpiTab => {
  return (
    tab === 'total-members' || tab === 'free-members' || tab === 'paid-members' || tab === 'mrr'
  );
};

// Extended data type for paid members chart with additional tooltip fields
type PaidMembersChartDataItem = GhAreaChartDataItem & {
  comped: number;
  gift: number;
  paid_subscribed?: number;
};

// Custom tooltip for paid members chart
const PaidMembersTooltipContent = ({
  active,
  payload,
  range,
  color,
  showBreakdown,
}: {
  active?: boolean;
  payload?: Array<{ value: number; payload: PaidMembersChartDataItem }>;
  range?: number;
  color?: string;
  showBreakdown?: boolean;
}) => {
  if (!active || !payload?.length) {
    return null;
  }

  const data = payload[0].payload;
  const { date, formattedValue, label, comped, gift } = data;
  const paidSubscriptions = data.value - (comped || 0) - (gift || 0);

  return (
    <div className="min-w-[200px] rounded-lg border bg-background px-3 py-2 shadow-lg">
      {date && (
        <div className="mb-1 text-sm text-foreground">
          {formatDisplayDateWithRange(date, range || 0)}
        </div>
      )}
      <div className="flex flex-col gap-1">
        {showBreakdown && (
          <>
            <div className="flex items-center gap-2">
              <div className="flex grow items-center justify-between gap-5">
                <div className="text-sm text-muted-foreground">Paid subscriptions</div>
                <div className="font-mono text-xs">{formatNumber(paidSubscriptions)}</div>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <div className="flex grow items-center justify-between gap-5">
                <div className="text-sm text-muted-foreground">Gift subscriptions</div>
                <div className="font-mono text-xs">
                  {gift !== undefined && gift > 0 ? formatNumber(gift) : '0'}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <div className="flex grow items-center justify-between gap-5">
                <div className="text-sm text-muted-foreground">Complimentary</div>
                <div className="font-mono text-xs">
                  {comped !== undefined && comped > 0 ? formatNumber(comped) : '0'}
                </div>
              </div>
            </div>
            <Separator />
          </>
        )}
        <div className="flex items-center gap-2">
          <span
            className="inline-block size-2 rounded-full opacity-50"
            style={{ backgroundColor: color || 'var(--chart-purple)' }}
          ></span>
          <div className="flex grow items-center justify-between gap-5">
            {label && <div className="text-sm text-muted-foreground">{label}</div>}
            <div className="font-mono font-medium">{formattedValue}</div>
          </div>
        </div>
      </div>
    </div>
  );
};

const GrowthKPIs: React.FC<{
  admin7Design: boolean;
  chartData: ChartDataItem[];
  totals: Totals;
  initialTab?: string;
  currencySymbol: string;
  isLoading: boolean;
  onTabChange?: (tab: KpiTab) => void;
}> = ({
  admin7Design,
  chartData: allChartData,
  totals,
  initialTab,
  currencySymbol,
  isLoading,
  onTabChange,
}) => {
  const validatedInitialTab = isValidTab(initialTab) ? initialTab : 'total-members';
  const [selectedTab, setCurrentTab] = useState<KpiTab>(validatedInitialTab);
  const { range } = useAnalytics();
  const paidMembersEnabled = usePaidMembersEnabled();
  const currentTab = paidMembersEnabled ? selectedTab : 'total-members';
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  // Update current tab if initialTab changes
  useEffect(() => {
    setCurrentTab(validatedInitialTab);
  }, [validatedInitialTab]);

  // Function to update tab and URL
  const handleTabChange = (tabValue: KpiTab) => {
    setCurrentTab(tabValue);
    const newSearchParams = new URLSearchParams(searchParams);
    newSearchParams.set('tab', tabValue);
    navigate(`?${newSearchParams.toString()}`, { replace: true });
    // Notify parent component of tab change
    if (onTabChange) {
      onTabChange(tabValue);
    }
  };

  const { totalMembers, freeMembers, paidMembers, mrr, percentChanges, directions } = totals;

  // Create chart data based on selected tab
  const { chartData, chartRange } = useMemo(() => {
    if (!allChartData || allChartData.length === 0) {
      return { chartData: [], chartRange: range };
    }

    // First sanitize the data based on the selected field
    let sanitizedData: ChartDataItem[] = [];
    let fieldName: keyof ChartDataItem = 'value';

    switch (currentTab) {
      case 'free-members':
        fieldName = 'free';
        break;
      case 'paid-members':
        fieldName = 'paid';
        break;
      case 'mrr': {
        fieldName = 'mrr';
        break;
      }
      default:
        fieldName = 'value';
    }

    sanitizedData = sanitizeChartData(allChartData, range, fieldName, 'exact');

    // Then map the sanitized data to the final format
    let processedData: GhAreaChartDataItem[] = [];

    switch (currentTab) {
      case 'free-members':
        processedData = sanitizedData.map((item) => {
          return {
            ...item,
            value: item.free,
            formattedValue: formatNumber(item.free),
            label: 'Free members',
          };
        });
        break;
      case 'paid-members':
        processedData = sanitizedData.map((item) => {
          return {
            ...item,
            value: item.paid,
            formattedValue: formatNumber(item.paid),
            label: 'Paid members',
            comped: item.comped,
            gift: item.gift,
            paid_subscribed: item.paid_subscribed,
          };
        });
        break;
      case 'mrr':
        processedData = sanitizedData.map((item) => {
          return {
            ...item,
            value: centsToDollars(item.mrr),
            formattedValue: `${currencySymbol}${formatNumber(centsToDollars(item.mrr))}`,
            label: 'MRR',
          };
        });
        break;
      default:
        processedData = sanitizedData.map((item) => {
          // Note: item.paid already includes comped members
          const currentTotal = item.free + item.paid;
          return {
            ...item,
            value: currentTotal,
            formattedValue: formatNumber(currentTotal),
            label: 'Total members',
          };
        });
    }

    return {
      chartData: processedData,
      chartRange: getEffectiveChartRange(range, allChartData, { fieldName }),
    };
  }, [currentTab, allChartData, range, currencySymbol]);

  const colors = {
    'total-members': 'var(--chart-darkblue)',
    'free-members': 'var(--chart-blue)',
    'paid-members': admin7Design ? 'var(--chart-teal)' : 'var(--chart-purple)',
    mrr: admin7Design ? 'var(--chart-purple)' : 'var(--chart-teal)',
  };

  const showDiff = range !== STATS_RANGES.allTime.value;

  return (
    <StatsKpiTabs<KpiTab>
      activeTab={currentTab}
      admin7Design={admin7Design}
      isLoading={isLoading}
      metrics={[
        {
          id: 'total-members',
          label: 'Total members',
          value: formatNumber(totalMembers),
          color: colors['total-members'],
          diffDirection: showDiff ? directions.total : 'hidden',
          diffValue: percentChanges.total,
        },
        {
          id: 'free-members',
          label: 'Free members',
          value: formatNumber(freeMembers),
          color: colors['free-members'],
          hidden: !paidMembersEnabled,
          diffDirection: showDiff ? directions.free : 'hidden',
          diffValue: percentChanges.free,
        },
        {
          id: 'paid-members',
          label: 'Paid members',
          value: formatNumber(paidMembers),
          color: colors['paid-members'],
          hidden: !paidMembersEnabled,
          diffDirection: showDiff ? directions.paid : 'hidden',
          diffValue: percentChanges.paid,
        },
        {
          id: 'mrr',
          label: 'MRR',
          value: `${currencySymbol}${formatNumber(centsToDollars(mrr))}`,
          color: colors.mrr,
          hidden: !paidMembersEnabled,
          diffDirection: showDiff ? directions.mrr : 'hidden',
          diffValue: percentChanges.mrr,
        },
      ]}
      onTabChange={handleTabChange}
    >
      <StatsAreaChart
        admin7Design={admin7Design}
        color={colors[currentTab]}
        data={chartData}
        dataFormatter={
          currentTab === 'mrr'
            ? (value: number) => {
                return `${currencySymbol}${formatNumber(value)}`;
              }
            : formatNumber
        }
        id={currentTab}
        range={chartRange}
        tooltipContent={
          currentTab === 'paid-members' ? (
            <PaidMembersTooltipContent
              color={colors['paid-members']}
              range={chartRange}
              showBreakdown={true}
            />
          ) : undefined
        }
      />
    </StatsKpiTabs>
  );
};

export default GrowthKPIs;
