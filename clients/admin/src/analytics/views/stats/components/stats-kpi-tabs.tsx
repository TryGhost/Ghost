import {
  BarChartLoadingIndicator,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Tabs,
  TabsList,
  TabsContent,
  TabsTrigger,
} from '@tryghost/shade/components';
import { GhAreaChart, KpiDropdownButton, KpiTabValue } from '@tryghost/shade/patterns';
import { Inline } from '@tryghost/shade/primitives';
import { cn } from '@tryghost/shade/utils';
import type { ComponentProps, CSSProperties, ReactNode } from 'react';

type Metric<Id extends string = string> = {
  id: Id;
  label: string;
  value: string | number;
  color: string;
  hidden?: boolean;
  loading?: boolean;
  diffDirection?: 'up' | 'down' | 'same' | 'hidden';
  diffValue?: string;
  testId?: string;
};

function Stat({ metric, mobile = false }: { metric: Metric; mobile?: boolean }) {
  const { label, value, diffDirection, diffValue, loading } = metric;
  const testId = mobile ? undefined : metric.testId;
  return (
    <span
      className={cn(
        'flex min-w-0 flex-col gap-1 text-left whitespace-normal',
        loading && 'opacity-50',
      )}
    >
      <span className="column-label text-sm">{label}</span>
      <Inline align="baseline" as="span" gap="sm" wrap>
        <span
          className="stat-value font-sans text-[clamp(28px,2vw,36px)]! tracking-[-0.015em]! wrap-anywhere slashed-zero"
          data-testid={testId}
        >
          {value}
        </span>
        {diffDirection && diffDirection !== 'hidden' && diffValue && (
          <span
            className={cn(
              'text-sm font-medium tabular-nums',
              diffDirection === 'up' && 'text-state-success',
              diffDirection === 'down' && 'text-state-danger',
              diffDirection === 'same' && 'text-muted-foreground',
            )}
            data-testid={testId ? `${testId}-diff` : undefined}
          >
            {diffDirection === 'up' && !diffValue.startsWith('+') && '+'}
            {diffValue}
          </span>
        )}
      </Inline>
    </span>
  );
}

type StatsKpiTabsProps<Id extends string> = {
  admin7Design: boolean;
  activeTab: Id;
  onTabChange: (tab: Id) => void;
  metrics: Metric<Id>[];
  isLoading: boolean;
  testId?: string;
  children: ReactNode;
};

export function StatsKpiTabs<Id extends string>({
  admin7Design,
  activeTab,
  onTabChange,
  metrics,
  isLoading,
  testId,
  children,
}: StatsKpiTabsProps<Id>) {
  if (isLoading) {
    return (
      <Inline
        align={admin7Design ? 'center' : 'start'}
        className={
          admin7Design
            ? 'h-[clamp(264px,calc(16vw+84px),404px)]'
            : '-mb-6 h-[calc(16vw+132px)] w-full'
        }
        justify="center"
      >
        <BarChartLoadingIndicator />
      </Inline>
    );
  }

  const visible = metrics.filter((metric) => !metric.hidden);
  const active = visible.find((metric) => metric.id === activeTab) ?? visible[0];
  // Growth keeps four reserved columns in the old layout, even on free-only sites.
  const fourColumns = metrics.length === 4;
  const single = visible.length === 1;
  const dropdown = !single || (!admin7Design && !fourColumns);
  const tabsClass = fourColumns ? 'hidden lg:visible! lg:grid!' : 'hidden md:visible! md:grid!';
  const legacyGrid = fourColumns
    ? 'grid-cols-4 analytics-phone:-mx-4'
    : 'auto-cols-fr grid-flow-col';
  const renderValue = (metric: Metric, mobile = false) =>
    admin7Design ? (
      <Stat metric={metric} mobile={mobile} />
    ) : (
      <KpiTabValue
        className={metric.loading ? 'opacity-50' : undefined}
        color={metric.color}
        data-testid={mobile ? undefined : metric.testId}
        diffDirection={mobile && !fourColumns ? undefined : metric.diffDirection}
        diffValue={metric.diffValue}
        label={metric.label}
        value={metric.value}
      />
    );

  return (
    <Tabs
      className={admin7Design ? 'min-w-0 [--kpi-chart-height:clamp(180px,16vw,320px)]' : undefined}
      data-testid={testId}
      value={active.id}
      variant={admin7Design ? 'navbar' : 'kpis'}
      onValueChange={(id) => {
        const metric = visible.find((item) => item.id === id);
        if (metric) {
          onTabChange(metric.id);
        }
      }}
    >
      <TabsList
        className={cn(
          admin7Design
            ? 'h-auto w-full auto-cols-fr grid-flow-col items-stretch gap-8 border-b'
            : ['-mx-6', legacyGrid],
          dropdown ? tabsClass : 'grid',
        )}
      >
        {visible.map((metric) => (
          <TabsTrigger
            key={metric.id}
            className={cn(
              admin7Design &&
                'h-auto min-w-0 items-start justify-start px-0 pt-0 pb-3 text-foreground after:bg-(--metric-color) hover:after:opacity-30',
              single && 'cursor-auto after:hidden',
            )}
            style={admin7Design ? ({ '--metric-color': metric.color } as CSSProperties) : undefined}
            value={metric.id}
          >
            {renderValue(metric)}
          </TabsTrigger>
        ))}
      </TabsList>
      {dropdown && (
        <DropdownMenu>
          <DropdownMenuTrigger className={fourColumns ? 'lg:hidden' : 'md:hidden'} asChild>
            <KpiDropdownButton
              className={
                admin7Design
                  ? 'justify-between border-b-2 px-0 pt-0 pb-3 hover:bg-transparent focus-visible:ring-1'
                  : 'analytics-phone:compact-kpi-selector'
              }
              style={admin7Design ? { borderBottomColor: active.color } : undefined}
            >
              {renderValue(active, true)}
            </KpiDropdownButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56">
            {visible.map((metric) => (
              <DropdownMenuItem key={metric.id} onClick={() => onTabChange(metric.id)}>
                {metric.label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      <TabsContent
        className={
          admin7Design ? 'mt-6' : 'my-4 [&_.recharts-cartesian-axis-tick-value]:fill-gray-500'
        }
        value={active.id}
      >
        {children}
      </TabsContent>
    </Tabs>
  );
}

export function StatsAreaChart({
  admin7Design,
  ...props
}: ComponentProps<typeof GhAreaChart> & { admin7Design: boolean }) {
  return (
    <GhAreaChart
      {...props}
      className={
        admin7Design
          ? 'aspect-auto h-(--kpi-chart-height) w-full'
          : '-mb-3 h-[16vw] max-h-[320px] min-h-[180px] w-full analytics-phone:compact-chart-gutter'
      }
      showHorizontalLines={!admin7Design}
    />
  );
}
