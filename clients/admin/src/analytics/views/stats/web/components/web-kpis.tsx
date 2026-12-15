import { StatsKpiTabs, StatsAreaChart } from '@/analytics/views/stats/components/stats-kpi-tabs';
import { KPI_METRICS } from '@/analytics/views/stats/web/web-kpi-metrics';
import { formatDuration, formatNumber, formatPercentage, getYRange } from '@tryghost/shade/utils';
import { getEffectiveChartRange, sanitizeChartData } from '@/shared/analytics/chart-helpers';
import { useMemo, useState } from 'react';

export interface KpiDataItem {
  date: string;
  [key: string]: string | number;
}

interface WebKPIsProps {
  admin7Design: boolean;
  data: KpiDataItem[] | null;
  range: number;
  isLoading: boolean;
}

const WebKPIs: React.FC<WebKPIsProps> = ({ admin7Design, data, range, isLoading }) => {
  const [currentTab, setCurrentTab] = useState('visits');
  const currentMetric = KPI_METRICS[currentTab];

  const chartData = useMemo(() => {
    if (!data) {
      return [];
    }

    return (
      sanitizeChartData<KpiDataItem>(
        data,
        range,
        currentMetric.dataKey as keyof KpiDataItem,
        'sum',
      )?.map((item: KpiDataItem) => {
        const value = Number(item[currentMetric.dataKey]);
        return {
          date: String(item.date),
          value,
          formattedValue: currentMetric.formatter(value),
          label: currentMetric.label,
        };
      }) || []
    );
  }, [data, range, currentMetric]);

  const chartRange = useMemo(() => {
    return getEffectiveChartRange(range, data || [], {
      fieldName: currentMetric.dataKey as keyof KpiDataItem,
    });
  }, [data, range, currentMetric]);

  // Calculate KPI values
  const getKpiValues = () => {
    if (!data?.length) {
      return { visits: 0, views: 0, bounceRate: 0, duration: 0 };
    }

    const totalVisits = data.reduce((sum, item) => sum + Number(item.visits), 0);
    const totalViews = data.reduce((sum, item) => sum + Number(item.pageviews), 0);

    // Ponderated KPIs calculation
    const _ponderatedKPIsTotal = (kpi: keyof (typeof data)[0]) => {
      return data.reduce((prev, curr) => {
        const currValue = Number(curr[kpi] ?? 0);
        const currVisits = Number(curr.visits);
        return prev + (currValue * currVisits) / totalVisits;
      }, 0);
    };

    const avgBounceRate = _ponderatedKPIsTotal('bounce_rate');
    const avgDuration = _ponderatedKPIsTotal('avg_session_sec');

    return {
      visits: formatNumber(totalVisits),
      views: formatNumber(totalViews),
      bounceRate: formatPercentage(avgBounceRate),
      duration: formatDuration(avgDuration),
    };
  };

  const kpiValues = getKpiValues();

  const visitorColor = admin7Design ? 'var(--chart-green)' : KPI_METRICS.visits.color;

  return (
    <StatsKpiTabs
      activeTab={currentTab}
      admin7Design={admin7Design}
      isLoading={isLoading}
      metrics={[
        { id: 'visits', label: 'Unique visitors', value: kpiValues.visits, color: visitorColor },
        {
          id: 'views',
          label: 'Total views',
          value: kpiValues.views,
          color: KPI_METRICS.views.color,
        },
      ]}
      testId="web-graph"
      onTabChange={setCurrentTab}
    >
      <StatsAreaChart
        admin7Design={admin7Design}
        color={currentTab === 'visits' ? visitorColor : currentMetric.color}
        data={chartData}
        id={currentTab}
        range={chartRange}
        showHours={true}
        yAxisRange={[0, getYRange(chartData).max]}
      />
    </StatsKpiTabs>
  );
};

export default WebKPIs;
