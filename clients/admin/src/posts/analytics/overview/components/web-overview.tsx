import React, { useMemo } from 'react';
import Sources from '@/posts/analytics/web/components/sources';
import { OverviewSection } from './overview-section';
import { PostKpi } from '@/posts/analytics/components/kpi-card';
import {
  BarChartLoadingIndicator,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyIndicator,
  Skeleton,
  SkeletonTable,
  Separator,
} from '@tryghost/shade/components';
import { type BaseSourceData, useNavigate, useParams } from '@tryghost/admin-x-framework';
import {
  GhAreaChart,
  type GhAreaChartDataItem,
  KpiCardHeader,
  KpiCardHeaderLabel,
  KpiCardHeaderValue,
} from '@tryghost/shade/patterns';
import { HTable } from '@tryghost/shade/primitives';
import { LucideIcon, formatNumber } from '@tryghost/shade/utils';
import { useAnalyticsData } from '@/shared/analytics/use-analytics-data';

interface WebOverviewProps {
  admin7Design: boolean;
  sourcesData: BaseSourceData[] | null;
  chartData?: GhAreaChartDataItem[];
  range: number;
  isLoading: boolean;
  visitors: number;
  isNewsletterShown?: boolean;
}

const WebOverview: React.FC<WebOverviewProps> = ({
  admin7Design,
  chartData,
  range,
  isLoading,
  visitors,
  sourcesData,
  isNewsletterShown = true,
}) => {
  const { postId } = useParams();
  const navigate = useNavigate();

  // Get site URL and icon for source favicons
  const { site } = useAnalyticsData();
  const siteUrl = site.url;
  const siteIcon = site.icon;

  // Calculate total visits for sources percentage calculation
  const totalSourcesVisits = useMemo(() => {
    if (!sourcesData) {
      return 0;
    }
    return sourcesData.reduce((sum, source) => sum + Number(source.visits || 0), 0);
  }, [sourcesData]);

  const hasSources = admin7Design ? totalSourcesVisits > 0 : !!sourcesData?.length;
  const sources = hasSources ? (
    <Sources
      admin7Design={admin7Design}
      data={sourcesData}
      range={range}
      siteIcon={siteIcon}
      siteUrl={siteUrl}
      topSourcesLimit={5}
      totalVisitors={totalSourcesVisits}
      tableOnly
    />
  ) : (
    <EmptyIndicator
      className="h-full py-10"
      description="Once someone visits this post, sources will show here"
      title="No visitors since you published this post"
    >
      <LucideIcon.Globe strokeWidth={1.5} />
    </EmptyIndicator>
  );

  if (admin7Design) {
    const breakdown = (
      <section
        className={
          isNewsletterShown ? 'order-1 min-w-0 pt-8' : 'order-1 col-span-full min-w-0 pt-8'
        }
      >
        <h3 className="section-heading border-b pb-3">Top sources</h3>
        {isLoading ? <SkeletonTable className="pt-6" /> : sources}
      </section>
    );
    return (
      <OverviewSection
        breakdown={breakdown}
        className={!isNewsletterShown ? 'col-span-full' : undefined}
        testId="web-performance"
        title="Web performance"
        to={`/posts/analytics/${postId}/web`}
      >
        <div data-testid="unique-visitors">
          <PostKpi
            label="Unique visitors"
            value={isLoading ? <Skeleton className="h-7 w-16" /> : formatNumber(visitors)}
            borderless
          />
        </div>
        <div className="mt-5 h-(--overview-chart-height)">
          {isLoading ? (
            <div className="grid h-full place-items-center">
              <BarChartLoadingIndicator />
            </div>
          ) : (
            <GhAreaChart
              className="aspect-auto size-full"
              color="var(--chart-green)"
              data={chartData || []}
              id="visitors"
              range={range}
              showHorizontalLines={false}
            />
          )}
        </div>
      </OverviewSection>
    );
  }

  return (
    <>
      <Card
        className={`group/datalist overflow-hidden ${!isNewsletterShown && 'col-span-2'}`}
        data-testid="web-performance"
      >
        <div className="relative flex items-center justify-between gap-6">
          <CardHeader className="analytics-phone:p-4">
            <CardTitle className="flex items-center gap-1.5 text-lg">
              <LucideIcon.Globe size={16} strokeWidth={1.5} />
              Web performance
            </CardTitle>
          </CardHeader>
          <Button
            className="absolute right-6 translate-x-10 opacity-0 transition-all duration-300 group-hover/datalist:translate-x-0 group-hover/datalist:opacity-100 focus-visible:translate-x-0 focus-visible:opacity-100 analytics-phone:right-4 analytics-phone:translate-x-0"
            size="sm"
            variant="subtle"
            onClick={() => {
              navigate(`/posts/analytics/${postId}/web`);
            }}
          >
            View more →
          </Button>
        </div>
        <CardContent className="analytics-phone:px-4 analytics-phone:pb-4">
          <div>
            <KpiCardHeader
              className="group relative flex grow flex-row items-start justify-between gap-5 border-none px-0 pt-0"
              data-testid="unique-visitors"
            >
              <div className="flex grow flex-col gap-1.5 border-none pb-0">
                <KpiCardHeaderLabel color="var(--chart-blue)">Unique visitors</KpiCardHeaderLabel>
                <KpiCardHeaderValue value={formatNumber(visitors)} />
              </div>
            </KpiCardHeader>
            <Separator />
            <div className="max-h-[288px] py-6 analytics-phone:py-4 [&_.recharts-cartesian-axis-tick-value]:fill-gray-500">
              {isLoading ? (
                <div className="flex h-[16vw] min-h-[240px] items-center justify-center">
                  <BarChartLoadingIndicator />
                </div>
              ) : (
                <GhAreaChart
                  className={'aspect-auto h-[240px] w-full analytics-phone:compact-chart-gutter'}
                  color="var(--chart-blue)"
                  data={chartData || []}
                  id="visitors"
                  range={range}
                  syncId="overview-charts"
                />
              )}
            </div>
          </div>
          {isNewsletterShown && (
            <div className={!isNewsletterShown ? '-mt-3' : 'border-t pt-3'}>
              <div>
                <div className="flex items-center justify-between gap-3 py-3">
                  <span className="font-medium text-muted-foreground">
                    How readers found this post
                  </span>
                  <HTable>Visitors</HTable>
                </div>
              </div>
              {sources}
            </div>
          )}
        </CardContent>
      </Card>
    </>
  );
};

export default WebOverview;
