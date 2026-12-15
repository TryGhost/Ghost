import React, { useEffect, useMemo, useState } from 'react';
import { type AvgsDataItem } from '@/analytics/views/stats/newsletters/newsletters';
import {
  BarChartLoadingIndicator,
  Button,
  type ChartConfig,
  ChartContainer,
  ChartTooltip,
  EmptyIndicator,
} from '@tryghost/shade/components';
import { StatsKpiTabs, StatsAreaChart } from '@/analytics/views/stats/components/stats-kpi-tabs';
import {
  LucideIcon,
  Recharts,
  calculateYAxisWidth,
  formatDisplayDate,
  formatNumber,
  formatPercentage,
} from '@tryghost/shade/utils';
import {
  getEffectiveChartRange,
  getPeriodText,
  sanitizeChartData,
} from '@/shared/analytics/chart-helpers';
import { useNavigate, useSearchParams } from '@tryghost/admin-x-framework';
import { useEmailTrackClicks, useEmailTrackOpens } from '@tryghost/admin-x-framework/api/settings';
import { useAnalytics } from '@/analytics/providers/analytics-context';

interface BarTooltipPayload {
  value: number;
  payload: AvgsDataItem;
}

interface BarTooltipProps {
  active?: boolean;
  payload?: BarTooltipPayload[];
  range?: number;
  showClicks: boolean;
}

export const BarTooltipContent = ({ active, payload, showClicks }: BarTooltipProps) => {
  if (!active || !payload?.length) {
    return null;
  }

  const currentItem = payload[0].payload;
  const sendDate =
    typeof currentItem.send_date === 'string'
      ? currentItem.send_date
      : currentItem.send_date.toISOString().split('T')[0];

  return (
    <div className="max-w-[240px] min-w-[220px] rounded-lg border bg-background px-3 py-2 shadow-lg">
      <div className="mb-2 flex w-full flex-col border-b pb-2">
        <span className="text-sm leading-tight font-semibold">{currentItem.post_title}</span>
        <span className="text-sm text-muted-foreground">Sent on {formatDisplayDate(sendDate)}</span>
      </div>

      <div className="mb-1 flex w-full justify-between">
        <span className="font-medium text-muted-foreground">Sent</span>
        <div className="ml-2 w-full text-right font-mono">{formatNumber(currentItem.sent_to)}</div>
      </div>

      <div className="mb-1 flex w-full justify-between">
        <span className="font-medium text-muted-foreground">Opens</span>
        <div className="ml-2 w-full text-right font-mono">
          <span className="text-muted-foreground">{formatNumber(currentItem.total_opens)} / </span>
          {formatPercentage(currentItem.open_rate)}
        </div>
      </div>

      {showClicks && (
        <div className="mb-1 flex w-full justify-between">
          <span className="font-medium text-muted-foreground">Clicks</span>
          <div className="ml-2 w-full text-right font-mono">
            {currentItem.total_clicks === undefined || currentItem.click_rate === undefined ? (
              '—'
            ) : (
              <>
                <span className="text-muted-foreground">
                  {formatNumber(currentItem.total_clicks)} /{' '}
                </span>
                {formatPercentage(currentItem.click_rate)}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

type Totals = {
  totalSubscribers: number;
  avgOpenRate: number;
  avgClickRate: number;
};

type SubscribersDataItem = {
  date: string;
  value: number;
};

const NewsletterKPIs: React.FC<{
  admin7Design: boolean;
  subscribersData: SubscribersDataItem[];
  avgsData: AvgsDataItem[];
  totals: Totals;
  isLoading: boolean;
  isAvgsLoading: boolean;
  isClicksLoading: boolean;
  periodError?: string;
  clickError?: string;
  onRetryPeriodStats: () => void;
  onRetryClickStats: () => void;
  initialTab?: string;
}> = ({
  admin7Design,
  subscribersData: allSubscribersData,
  avgsData,
  totals,
  isLoading,
  isAvgsLoading,
  isClicksLoading,
  periodError,
  clickError,
  onRetryPeriodStats,
  onRetryClickStats,
  initialTab = 'total-subscribers',
}) => {
  const [selectedTab, setCurrentTab] = useState(initialTab);
  const [isHoveringClickable, setIsHoveringClickable] = useState(false);
  const { range } = useAnalytics();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const emailTrackClicksEnabled = useEmailTrackClicks();
  const emailTrackOpensEnabled = useEmailTrackOpens();
  const currentTab =
    (selectedTab === 'avg-open-rate' && emailTrackOpensEnabled) ||
    (selectedTab === 'avg-click-rate' && emailTrackClicksEnabled)
      ? selectedTab
      : 'total-subscribers';

  const { totalSubscribers, avgOpenRate, avgClickRate } = totals;

  // Sanitize subscribers data (API returns cumulative values, not deltas)
  const subscribersData = useMemo(() => {
    if (!allSubscribersData || allSubscribersData.length === 0) {
      return [];
    }

    let sanitizedData: SubscribersDataItem[] = [];

    // First sanitize the data based on range
    // Use 'exact' aggregation type since we have cumulative values
    sanitizedData = sanitizeChartData(allSubscribersData, range, 'value', 'exact');

    const processedData = sanitizedData.map((item) => ({
      ...item,
      formattedValue: formatNumber(item.value),
      label: 'Total Subscribers',
    }));

    return processedData;
  }, [allSubscribersData, range]);

  const chartRange = useMemo(() => {
    return getEffectiveChartRange(range, allSubscribersData || []);
  }, [allSubscribersData, range]);

  const subscribersDiff = useMemo(() => {
    if (!subscribersData || subscribersData.length <= 1) {
      return {
        direction: 'same' as const,
        value: '0%',
      };
    }

    const prev = subscribersData[0]?.value ?? 0;
    const curr = subscribersData[subscribersData.length - 1]?.value ?? 0;

    // Calculate direction
    let direction: 'up' | 'down' | 'same' = 'same';
    if (curr > prev) {
      direction = 'up';
    } else if (curr < prev) {
      direction = 'down';
    }

    // Calculate percentage difference
    let value: string;
    if (prev === 0) {
      value = curr === 0 ? '0%' : '+100%';
    } else {
      const diff = ((curr - prev) / prev) * 100;
      const rounded = Math.round(diff * 10) / 10;
      value = `${diff >= 0 ? '+' : ''}${rounded}%`;
    }

    return { direction, value };
  }, [subscribersData]);

  // Update current tab if initialTab changes
  useEffect(() => {
    setCurrentTab(initialTab);
  }, [initialTab]);

  // Function to update tab and URL
  const handleTabChange = (tabValue: string) => {
    setCurrentTab(tabValue);
    const newSearchParams = new URLSearchParams(searchParams);
    newSearchParams.set('tab', tabValue);
    navigate(`?${newSearchParams.toString()}`, { replace: true });
  };

  const barChartConfig = {
    open_rate: {
      label: 'Open rate',
    },
  } satisfies ChartConfig;

  const tabConfig = useMemo(
    () => ({
      'total-subscribers': {
        color: 'var(--chart-darkblue)',
        datakey: 'value',
      },
      'avg-open-rate': {
        color: 'var(--chart-blue)',
        datakey: 'open_rate',
      },
      'avg-click-rate': {
        color: 'var(--chart-teal)',
        datakey: 'click_rate',
      },
    }),
    [],
  );

  // Calculate dynamic domain and ticks based on current tab's data
  const { barDomain, barTicks } = useMemo(() => {
    if (!avgsData || avgsData.length === 0 || currentTab === 'total-subscribers') {
      return { barDomain: [0, 1], barTicks: [0, 1] };
    }

    const dataKey = tabConfig[currentTab].datakey;
    // Extract values for the current data key
    const values = avgsData
      .map((item) => item[dataKey as keyof AvgsDataItem])
      .filter((val) => typeof val === 'number');

    if (values.length === 0) {
      return { barDomain: [0, 1], barTicks: [0, 1] };
    }

    // Include the avg line value so the y-axis always contains both the
    // tallest bar and the avg reference line.
    const avgForTab = currentTab === 'avg-open-rate' ? avgOpenRate : avgClickRate;
    const bucketValue = values.reduce((maximum, value) => Math.max(maximum, value), avgForTab);

    // Min is always 0. Upper limit:
    //   < 1%       → 1%
    //   1% – 10%   → next whole percent above
    //   10% – 100% → next multiple of 10 above
    const finalMin = 0;
    let finalMax;
    if (bucketValue < 0.01) {
      finalMax = 0.01;
    } else if (bucketValue < 0.1) {
      finalMax = (Math.floor(bucketValue * 100) + 1) / 100;
    } else {
      finalMax = (Math.floor(bucketValue * 10) + 1) / 10;
    }

    return {
      barDomain: [finalMin, finalMax],
      barTicks: [finalMin, finalMax],
    };
  }, [avgsData, currentTab, tabConfig, avgOpenRate, avgClickRate]);

  const showAvgLine =
    (currentTab === 'avg-open-rate' && avgOpenRate > barDomain[0] && avgOpenRate < barDomain[1]) ||
    (currentTab === 'avg-click-rate' && avgClickRate > barDomain[0] && avgClickRate < barDomain[1]);
  const avgValue = currentTab === 'avg-open-rate' ? avgOpenRate : avgClickRate;
  const activeError = periodError || (currentTab === 'avg-click-rate' ? clickError : undefined);
  const activeLoading = isAvgsLoading || (currentTab === 'avg-click-rate' && isClicksLoading);

  return (
    <StatsKpiTabs
      activeTab={currentTab}
      admin7Design={admin7Design}
      isLoading={isLoading}
      metrics={[
        {
          id: 'total-subscribers',
          label: 'Total subscribers',
          value: formatNumber(totalSubscribers),
          color: tabConfig['total-subscribers'].color,
          diffDirection: subscribersDiff.direction,
          diffValue: subscribersDiff.value,
          testId: 'total-subscribers-value',
        },
        {
          id: 'avg-open-rate',
          label: 'Avg. open rate',
          color: tabConfig['avg-open-rate'].color,
          hidden: !emailTrackOpensEnabled,
          loading: isAvgsLoading,
          value: periodError || isAvgsLoading ? '—' : formatPercentage(avgOpenRate),
        },
        {
          id: 'avg-click-rate',
          label: 'Avg. click rate',
          color: tabConfig['avg-click-rate'].color,
          hidden: !emailTrackClicksEnabled,
          loading: isAvgsLoading || isClicksLoading,
          value:
            periodError || clickError || isAvgsLoading || isClicksLoading
              ? '—'
              : formatPercentage(avgClickRate),
        },
      ]}
      onTabChange={handleTabChange}
    >
      {currentTab === 'total-subscribers' && (
        <StatsAreaChart
          admin7Design={admin7Design}
          color={tabConfig['total-subscribers'].color}
          data={subscribersData}
          id="total-subscribers"
          range={chartRange}
        />
      )}

      {currentTab !== 'total-subscribers' && (
        <>
          {activeError ? (
            <div className="flex h-[320px] flex-col items-center justify-center gap-3" role="alert">
              <p>{activeError}</p>
              <Button
                variant="outline"
                onClick={periodError ? onRetryPeriodStats : onRetryClickStats}
              >
                Retry
              </Button>
            </div>
          ) : activeLoading ? (
            <div className="h-[320px] w-full items-center justify-center">
              <BarChartLoadingIndicator />
            </div>
          ) : avgsData && avgsData.length > 0 ? (
            <>
              <ChartContainer
                className={
                  admin7Design
                    ? 'aspect-auto h-(--kpi-chart-height) w-full'
                    : 'aspect-auto h-[200px] w-full md:h-[220px] xl:h-[320px] analytics-phone:compact-chart-gutter'
                }
                config={barChartConfig}
              >
                <Recharts.BarChart
                  className={isHoveringClickable ? 'cursor-pointer!' : ''}
                  data={avgsData}
                  margin={{
                    top: 20,
                  }}
                  onClick={(e) => {
                    // Recharts types activePayload as `any`; narrow the row we read.
                    const activePostId = (
                      e.activePayload?.[0] as { payload?: { post_id?: string } } | undefined
                    )?.payload?.post_id;
                    if (activePostId) {
                      navigate(`/posts/analytics/${activePostId}`);
                    }
                  }}
                  onMouseLeave={() => setIsHoveringClickable(false)}
                  onMouseMove={(e) => {
                    const activePostId = (
                      e.activePayload?.[0] as { payload?: { post_id?: string } } | undefined
                    )?.payload?.post_id;
                    setIsHoveringClickable(!!activePostId);
                  }}
                >
                  <Recharts.CartesianGrid
                    horizontal={!admin7Design}
                    stroke="var(--border)"
                    vertical={false}
                  />
                  <Recharts.XAxis
                    axisLine={{ stroke: 'var(--border)', strokeWidth: 1 }}
                    dataKey="post_id"
                    interval={0}
                    stroke="var(--border)"
                    tickFormatter={() => ''}
                    tickLine={false}
                    tickMargin={10}
                  />
                  <Recharts.YAxis
                    axisLine={false}
                    domain={barDomain}
                    tickFormatter={(value: number) => formatPercentage(value)}
                    tickLine={false}
                    ticks={barTicks}
                    width={calculateYAxisWidth(barTicks, (value: number) =>
                      formatPercentage(value),
                    )}
                  />
                  <ChartTooltip
                    content={<BarTooltipContent showClicks={!!emailTrackClicksEnabled} />}
                    cursor={false}
                    isAnimationActive={false}
                    position={{ y: 10 }}
                  />
                  {showAvgLine && (
                    <Recharts.ReferenceLine
                      label={{
                        value: `${formatPercentage(avgValue)}`,
                        position: 'left',
                        offset: 8,
                        fill: 'var(--muted-foreground)',
                      }}
                      opacity={0.5}
                      stroke="var(--muted-foreground)"
                      strokeDasharray="4 4"
                      y={avgValue}
                    />
                  )}
                  <Recharts.Bar
                    activeBar={{ fillOpacity: 1 }}
                    dataKey={tabConfig[currentTab].datakey}
                    fill={tabConfig[currentTab].color}
                    fillOpacity={admin7Design ? 0.4 : 0.6}
                    isAnimationActive={false}
                    maxBarSize={32}
                    minPointSize={3}
                    radius={admin7Design ? 2 : 4}
                  />
                </Recharts.BarChart>
              </ChartContainer>
              <div className="-mt-4 text-center text-sm text-muted-foreground">
                Newsletters {currentTab === 'avg-open-rate' ? 'opens' : 'clicks'} in this period
              </div>
            </>
          ) : (
            <EmptyIndicator
              className="size-full py-20"
              title={`No newsletters ${getPeriodText(range)}`}
            >
              <LucideIcon.Mail strokeWidth={1.5} />
            </EmptyIndicator>
          )}
        </>
      )}
    </StatsKpiTabs>
  );
};

export default NewsletterKPIs;
