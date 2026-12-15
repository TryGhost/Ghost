import React from 'react';
import {
  BarChartLoadingIndicator,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyCard,
  EmptyIndicator,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@tryghost/shade/components';
import {
  GhAreaChart,
  type GhAreaChartDataItem,
  KpiCardHeader,
  KpiCardHeaderLabel,
  KpiCardHeaderValue,
} from '@tryghost/shade/patterns';
import { Grid, Inline, Stack } from '@tryghost/shade/primitives';
import { LucideIcon, cn, formatNumber } from '@tryghost/shade/utils';
import { STATS_RANGES } from '@/shared/analytics/constants';
import { getPeriodText, centsToDollars } from '@/shared/analytics/chart-helpers';
import {
  usePaidMembersEnabled,
  useWebAnalyticsEnabled,
} from '@tryghost/admin-x-framework/api/settings';
import { useAnalytics } from '@/analytics/providers/analytics-context';
import { useAnalyticsData } from '@/shared/analytics/use-analytics-data';
import { upgradeRoute } from '@tryghost/admin-x-framework/api/config';
import { useHostLimits } from '@tryghost/admin-x-framework/hooks';
import { useNavigate } from '@tryghost/admin-x-framework';
import { navigateTo } from '@/utils/navigation';

interface OverviewKPICardProps {
  admin7Design: boolean;
  title: string;
  iconName?: keyof typeof LucideIcon;
  description: string;
  diffDirection?: 'up' | 'down' | 'same' | 'empty';
  diffValue?: string;
  formattedValue: string;
  trendingFromValue?: string;
  children?: React.ReactNode;
  onClick: () => void;
}

const OverviewKPICard: React.FC<OverviewKPICardProps> = ({
  admin7Design,
  title,
  iconName,
  description,
  diffDirection,
  diffValue,
  formattedValue,
  trendingFromValue,
  children,
  onClick,
}) => {
  const { range } = useAnalytics();
  const IconComponent = iconName && (LucideIcon[iconName] as LucideIcon.LucideIcon);

  // Construct tooltip message based on input parameters
  const diffTooltip = React.useMemo(() => {
    if (
      !diffDirection ||
      diffDirection === 'empty' ||
      range === STATS_RANGES.allTime.value ||
      !diffValue
    ) {
      return '';
    }

    const directionText = diffDirection === 'up' ? 'up' : diffDirection === 'down' ? 'down' : 'at';

    // Get period text and clean it up for tooltip
    const periodText = getPeriodText(range);
    const timeRangeText = periodText
      .replace('in the ', '') // Remove "in the " prefix
      .replace(/^\(|\)$/g, ''); // Remove parentheses for "(all time)"

    if (diffDirection === 'same') {
      return (
        <span>
          You&apos;re trending at the same level as{' '}
          <span className="font-semibold">{formattedValue}</span> compared to the{' '}
          <span className="font-semibold">{timeRangeText}</span>
        </span>
      );
    }

    return (
      <span>
        You&apos;re trending{' '}
        <span className="font-semibold">
          {directionText} {diffValue}
        </span>{' '}
        from <span className="font-semibold">{trendingFromValue}</span> compared to the{' '}
        {timeRangeText}
      </span>
    );
  }, [diffDirection, diffValue, trendingFromValue, formattedValue, range]);

  if (admin7Design) {
    return (
      <Stack className="group min-w-0" data-testid={title} gap="md">
        <Stack className="grow border-b pb-3" gap="xs">
          <Inline gap="xs" justify="between">
            <span className="column-label text-sm">{title}</span>
            <Button
              aria-label={`View more — ${title}`}
              className="-my-1.5 px-0 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
              size="sm"
              variant="link"
              onClick={onClick}
            >
              View more →
            </Button>
          </Inline>
          <Inline align="baseline" gap="sm" wrap>
            <span
              className="stat-value font-sans text-[clamp(28px,2vw,36px)]! tracking-[-0.015em]! wrap-anywhere slashed-zero"
              data-testid="kpi-card-header-value"
            >
              {formattedValue}
            </span>
            {diffTooltip && (
              <TooltipProvider delayDuration={0}>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span
                      className={cn(
                        'cursor-default text-sm font-medium tabular-nums focus-visible:ring-1 focus-visible:ring-focus-ring',
                        diffDirection === 'up' && 'text-state-success',
                        diffDirection === 'down' && 'text-state-danger',
                        diffDirection === 'same' && 'text-muted-foreground',
                      )}
                      data-testid="kpi-card-header-diff"
                      tabIndex={0}
                    >
                      {diffDirection === 'up' && '+'}
                      {diffValue}
                    </span>
                  </TooltipTrigger>
                  <TooltipContent className="max-w-60">{diffTooltip}</TooltipContent>
                </Tooltip>
              </TooltipProvider>
            )}
          </Inline>
        </Stack>
        {children}
      </Stack>
    );
  }

  return (
    <Card className="group" data-testid={title}>
      <CardHeader className="hidden">
        <CardTitle>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <KpiCardHeader className="relative flex grow flex-row items-start justify-between gap-5 border-none pb-2 xl:pb-4 analytics-phone:px-4 analytics-phone:pt-4">
        <div className="flex grow flex-col gap-1.5 border-none pb-0">
          <KpiCardHeaderLabel className="transition-all group-hover:text-foreground">
            {IconComponent && <IconComponent size={16} strokeWidth={1.5} />}
            {title}
          </KpiCardHeaderLabel>
          <KpiCardHeaderValue
            diffDirection={range === STATS_RANGES.allTime.value ? 'hidden' : diffDirection}
            diffTooltip={diffTooltip}
            diffValue={diffValue}
            value={formattedValue}
          />
        </div>
        <Button
          className="absolute right-6 translate-x-10 opacity-0 transition-all duration-200 group-hover:translate-x-0 group-hover:opacity-100 focus-visible:translate-x-0 focus-visible:opacity-100 analytics-phone:right-4 analytics-phone:translate-x-0"
          size="sm"
          variant="subtle"
          onClick={onClick}
        >
          View more →
        </Button>
      </KpiCardHeader>
      <CardContent className="analytics-phone:px-4 analytics-phone:pb-4">{children}</CardContent>
    </Card>
  );
};

interface OverviewKPIsProps {
  admin7Design: boolean;
  kpiValues: { visits: string };
  visitorsChartData: GhAreaChartDataItem[];
  visitorsChartRange: number;
  visitorsYRange: [number, number];
  growthTotals: {
    directions: { total: 'up' | 'down' | 'same' | 'empty'; mrr: 'up' | 'down' | 'same' | 'empty' };
    percentChanges: { total: string; mrr: string };
    totalMembers: number;
    mrr: number;
  };
  membersChartData: GhAreaChartDataItem[];
  mrrChartData: GhAreaChartDataItem[];
  growthChartRange: number;
  currencySymbol: string;
  isLoading: boolean;
}

const OverviewKPIs: React.FC<OverviewKPIsProps> = ({
  admin7Design,
  kpiValues,
  visitorsChartData,
  visitorsChartRange,
  visitorsYRange,
  growthTotals,
  membersChartData,
  mrrChartData,
  growthChartRange,
  currencySymbol,
  isLoading,
}) => {
  const navigate = useNavigate();
  const webAnalyticsEnabled = useWebAnalyticsEnabled();
  const paidMembersEnabled = usePaidMembersEnabled();
  const hostLimits = useHostLimits();
  const { config } = useAnalyticsData();
  const isWebAnalyticsLimited = hostLimits?.limitAnalytics?.disabled === true;

  const areaChartClassName = admin7Design
    ? 'aspect-auto h-[clamp(116px,9vw,164px)]'
    : '-mb-3 h-[10vw] max-h-[200px] min-h-[100px] hover:cursor-pointer!';

  if (isLoading) {
    if (admin7Design) {
      return (
        <Inline className="h-[clamp(200px,15vw,260px)]" justify="center">
          <BarChartLoadingIndicator />
        </Inline>
      );
    }
    return (
      <EmptyCard className="flex h-[calc(10vw+116px)] max-h-[416px] min-h-20 items-center justify-center hover:cursor-pointer!">
        <BarChartLoadingIndicator />
      </EmptyCard>
    );
  }

  // Calculate number of cards being displayed
  const showWebAnalytics = webAnalyticsEnabled;
  const showUpgradeCTA = isWebAnalyticsLimited && !showWebAnalytics;
  const showMembers = true; // Always shown
  const showMRR = paidMembersEnabled;

  // Determine number of columns to display, 1, 2, or 3
  const cardCount = [showWebAnalytics, showUpgradeCTA, showMembers, showMRR].filter(Boolean).length;
  let cols = 'lg:grid-cols-3';
  if (cardCount === 2) {
    cols = 'lg:grid-cols-2';
  } else if (cardCount === 1) {
    cols = 'lg:grid-cols-1';
  }
  const containerClass = admin7Design
    ? '@[720px]/overview:grid-flow-col @[720px]/overview:auto-cols-fr @[720px]/overview:grid-cols-none'
    : `flex flex-col lg:grid ${cols} analytics-phone:gap-4`;

  return (
    <Grid className={containerClass} gap={admin7Design ? '2xl' : 'xl'}>
      {showWebAnalytics && !showUpgradeCTA && (
        <OverviewKPICard
          admin7Design={admin7Design}
          description="Number of individual people who visited your website"
          diffDirection="empty"
          formattedValue={kpiValues.visits}
          iconName="Globe"
          title="Unique visitors"
          onClick={() => {
            navigate('/analytics/web/');
          }}
        >
          <GhAreaChart
            className={areaChartClassName}
            color={admin7Design ? 'var(--chart-green)' : 'var(--chart-blue)'}
            data={visitorsChartData}
            id="visitors"
            range={visitorsChartRange}
            showHorizontalLines={!admin7Design}
            showYAxisValues={false}
            syncId="overview-charts"
            yAxisRange={visitorsYRange}
          />
        </OverviewKPICard>
      )}

      {showUpgradeCTA && (
        <Card variant={admin7Design ? 'plain' : 'outline'}>
          <CardHeader className="hidden">
            <CardTitle>Unlock web analytics</CardTitle>
            <CardDescription>
              Get the full picture of what&apos;s working with detailed, cookie-free traffic
              analytics.
            </CardDescription>
          </CardHeader>
          <CardContent
            className={cn(
              'flex h-full items-center justify-center p-6 analytics-phone:p-4',
              admin7Design && 'border-0 p-0',
            )}
          >
            <EmptyIndicator
              actions={
                <Button variant="outline" onClick={() => navigateTo(upgradeRoute(config))}>
                  Upgrade now
                </Button>
              }
              className="py-10"
              description={`Get the full picture of what's working with detailed, cookie-free traffic analytics.`}
              title="Unlock web analytics"
            >
              <LucideIcon.ChartSpline />
            </EmptyIndicator>
          </CardContent>
        </Card>
      )}

      {showMembers && (
        <OverviewKPICard
          admin7Design={admin7Design}
          description="How number of members of your publication changed over time"
          diffDirection={growthTotals.directions.total}
          diffValue={growthTotals.percentChanges.total}
          formattedValue={formatNumber(growthTotals.totalMembers)}
          iconName="User"
          title="Members"
          trendingFromValue={`${formatNumber(membersChartData[0]?.value ?? 0)}`}
          onClick={() => {
            navigate('/analytics/growth/?tab=total-members');
          }}
        >
          <GhAreaChart
            className={areaChartClassName}
            color="var(--chart-darkblue)"
            data={membersChartData}
            id="members"
            range={growthChartRange}
            showHorizontalLines={!admin7Design}
            showYAxisValues={false}
            syncId="overview-charts"
          />
        </OverviewKPICard>
      )}

      {showMRR && (
        <OverviewKPICard
          admin7Design={admin7Design}
          description="Monthly recurring revenue changes over time"
          diffDirection={growthTotals.directions.mrr}
          diffValue={growthTotals.percentChanges.mrr}
          formattedValue={`${currencySymbol}${formatNumber(centsToDollars(growthTotals.mrr))}`}
          iconName="Coins"
          title="MRR"
          trendingFromValue={`${currencySymbol}${formatNumber(mrrChartData[0]?.value ?? 0)}`}
          onClick={() => {
            navigate('/analytics/growth/?tab=mrr');
          }}
        >
          <GhAreaChart
            className={areaChartClassName}
            color={admin7Design ? 'var(--chart-purple)' : 'var(--chart-teal)'}
            data={mrrChartData}
            id="mrr"
            range={growthChartRange}
            showHorizontalLines={!admin7Design}
            showYAxisValues={false}
            syncId="overview-charts"
          />
        </OverviewKPICard>
      )}
    </Grid>
  );
};

export default OverviewKPIs;
