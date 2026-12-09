import {
  AnalyticsSheetContent as SheetContent,
  AnalyticsSheetHeader as SheetHeader,
} from '@/shared/analytics/compact-data-list';
import { mobileAnalyticsViewAll } from '@/shared/analytics/compact-data-list';
import {
  GrowthMetricCell,
  compactGrowthRow,
  compactGrowthSource,
  compactGrowthTable,
} from '@/shared/analytics/growth-table';
import { useFeatureFlag } from '@tryghost/admin-x-framework/hooks';
import DisabledSourcesIndicator from '@/shared/analytics/disabled-sources-indicator';
import React from 'react';
import SourceIcon from '@/shared/analytics/source-icon';
import {
  type BaseSourceData,
  type ProcessedSourceData,
  extendSourcesWithPercentages,
  processSources,
} from '@tryghost/admin-x-framework';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  EmptyIndicator,
  Sheet,
  SheetDescription,
  SheetTitle,
  SheetTrigger,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@tryghost/shade/components';
import { centsToDollars } from '@/shared/analytics/chart-helpers';
import { LucideIcon, cn, formatNumber } from '@tryghost/shade/utils';
import {
  useMembersTrackSources,
  usePaidMembersEnabled,
} from '@tryghost/admin-x-framework/api/settings';

// Default source icon URL - apps can override this
const DEFAULT_SOURCE_ICON_URL = 'https://www.google.com/s2/favicons?domain=ghost.org&sz=64';

interface SourcesTableProps {
  data: ProcessedSourceData[] | null;
  mode: 'visits' | 'growth';
  range?: number;
  defaultSourceIconUrl?: string;
  getPeriodText?: (range: number) => string;
  headerStyle?: 'card' | 'table';
  children?: React.ReactNode;
}

const SourcesTable: React.FC<SourcesTableProps> = ({
  headerStyle = 'table',
  children = 'Source',
  data,
  mode,
  defaultSourceIconUrl = DEFAULT_SOURCE_ICON_URL,
}) => {
  const paidMembersEnabled = usePaidMembersEnabled();
  const mobile = useFeatureFlag('admin7Mobile');

  if (mode === 'growth') {
    return (
      <Table className={mobile ? compactGrowthTable : undefined}>
        <TableHeader className={mobile ? 'max-lg:@max-[800px]/growth:hidden' : undefined}>
          <TableRow>
            <TableHead
              className="min-w-[320px]"
              variant={headerStyle === 'table' ? 'default' : 'cardhead'}
            >
              {children}
            </TableHead>
            <TableHead className="w-[110px] text-right">Free members</TableHead>
            {paidMembersEnabled && (
              <>
                <TableHead className="w-[110px] text-right">Paid members</TableHead>
                <TableHead className="w-[100px] text-right">MRR impact</TableHead>
              </>
            )}
          </TableRow>
        </TableHeader>
        <TableBody>
          {data?.map((row) => {
            return (
              <TableRow
                key={row.source}
                className={cn('last:border-none', mobile && compactGrowthRow)}
              >
                <TableCell
                  className={
                    mobile
                      ? 'max-lg:@max-[800px]/growth:col-span-full max-lg:@max-[800px]/growth:min-w-0 max-lg:@max-[800px]/growth:p-0 max-lg:@max-[800px]/growth:font-semibold max-lg:@max-[800px]/growth:[overflow-wrap:anywhere] max-lg:@max-[800px]/growth:whitespace-normal'
                      : undefined
                  }
                >
                  {row.linkUrl ? (
                    <a
                      className={cn('group flex items-center gap-2', mobile && compactGrowthSource)}
                      href={row.linkUrl}
                      rel="noreferrer"
                      target="_blank"
                    >
                      <SourceIcon
                        defaultSourceIconUrl={defaultSourceIconUrl}
                        displayName={row.displayName}
                        iconSrc={row.iconSrc}
                      />
                      <span className="group-hover:underline">{row.displayName}</span>
                    </a>
                  ) : (
                    <span className={cn('flex items-center gap-2', mobile && compactGrowthSource)}>
                      <SourceIcon
                        defaultSourceIconUrl={defaultSourceIconUrl}
                        displayName={row.displayName}
                        iconSrc={row.iconSrc}
                      />
                      <span>{row.displayName}</span>
                    </span>
                  )}
                </TableCell>
                <GrowthMetricCell label="Free members">
                  +{formatNumber(row.free_members || 0)}
                </GrowthMetricCell>
                {paidMembersEnabled && (
                  <>
                    <GrowthMetricCell label="Paid members">
                      +{formatNumber(row.paid_members || 0)}
                    </GrowthMetricCell>
                    <GrowthMetricCell label="MRR impact">
                      +${formatNumber(centsToDollars(row.mrr || 0))}
                    </GrowthMetricCell>
                  </>
                )}
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    );
  }
};

interface SourcesCardProps {
  title?: string;
  description?: string;
  data: BaseSourceData[] | null;
  mode?: 'visits' | 'growth';
  range?: number;
  totalVisitors?: number;
  siteUrl?: string;
  siteIcon?: string;
  defaultSourceIconUrl?: string;
  getPeriodText?: (range: number) => string;
  className?: string;
}

const GrowthSources: React.FC<SourcesCardProps> = ({
  title = 'Top sources',
  description,
  data,
  mode = 'visits',
  range = 30,
  totalVisitors = 0,
  siteUrl,
  siteIcon,
  defaultSourceIconUrl = DEFAULT_SOURCE_ICON_URL,
  getPeriodText,
  className,
}) => {
  const membersTrackSources = useMembersTrackSources();
  const mobile = useFeatureFlag('admin7Mobile') && mode === 'growth';
  // Process and group sources data with pre-computed icons and display values
  const processedData = React.useMemo(() => {
    return processSources({
      data,
      mode,
      siteUrl,
      siteIcon,
      defaultSourceIconUrl,
    });
  }, [data, siteUrl, siteIcon, mode, defaultSourceIconUrl]);

  // Extend processed data with percentage values for visits mode
  const extendedData = React.useMemo(() => {
    return extendSourcesWithPercentages({
      processedData,
      totalVisitors,
      mode,
    });
  }, [processedData, totalVisitors, mode]);

  const topSources = extendedData.slice(0, 10);

  // Generate description based on mode and range
  const cardDescription =
    description ||
    (mode === 'growth'
      ? 'Where did your growth come from?'
      : `How readers found your ${range ? 'site' : 'post'}${range && getPeriodText ? ` ${getPeriodText(range)}` : ''}`);

  const sheetTitle = mode === 'growth' ? 'Sources' : 'Top sources';
  const sheetDescription =
    mode === 'growth'
      ? 'Where did your growth come from?'
      : `How readers found your ${range ? 'site' : 'post'}${range && getPeriodText ? ` ${getPeriodText(range)}` : ''}`;

  return (
    <Card
      className={cn(
        'group/datalist w-full max-w-[calc(100vw-64px)] overflow-x-auto sidebar:max-w-[calc(100vw-64px-280px)]',
        mobile && '@container/growth max-lg:max-w-full max-lg:overflow-x-visible',
        className,
      )}
      data-testid="top-sources-card"
    >
      {(topSources.length <= 0 || mobile) && (
        <CardHeader
          className={cn(
            mobile && 'max-lg:@max-[400px]/growth:p-4',
            mobile && topSources.length > 0 && 'lg:hidden @[800px]/growth:hidden',
          )}
        >
          <CardTitle>{title}</CardTitle>
          <CardDescription
            className={mobile ? 'max-lg:@max-[800px]/growth:text-pretty' : undefined}
          >
            {cardDescription}
          </CardDescription>
        </CardHeader>
      )}
      <CardContent
        className={
          mobile ? 'max-lg:@max-[400px]/growth:px-4 max-lg:@max-[400px]/growth:pb-4' : undefined
        }
      >
        {mode === 'growth' && !membersTrackSources ? (
          <DisabledSourcesIndicator className="py-10" />
        ) : topSources.length > 0 ? (
          <SourcesTable
            data={topSources}
            defaultSourceIconUrl={defaultSourceIconUrl}
            getPeriodText={getPeriodText}
            headerStyle="card"
            mode={mode}
            range={range}
          >
            <CardHeader>
              <CardTitle>{title}</CardTitle>
              <CardDescription>{cardDescription}</CardDescription>
            </CardHeader>
          </SourcesTable>
        ) : (
          <div className="py-20 text-center text-sm text-gray-700">
            <EmptyIndicator
              className="h-full"
              description={
                mode === 'growth' && `Once someone signs up on this post, sources will show here`
              }
              title={`No sources data available ${getPeriodText ? getPeriodText(range) : ''}`}
            >
              <LucideIcon.UserPlus strokeWidth={1.5} />
            </EmptyIndicator>
          </div>
        )}
      </CardContent>
      {extendedData.length > 10 && (
        <CardFooter
          className={
            mobile ? 'max-lg:@max-[400px]/growth:px-4 max-lg:@max-[400px]/growth:pb-4' : undefined
          }
        >
          <Sheet>
            <SheetTrigger asChild>
              <Button className={mobile ? mobileAnalyticsViewAll : undefined} variant="subtle">
                View all <LucideIcon.TableOfContents />
              </Button>
            </SheetTrigger>
            <SheetContent className="overflow-y-auto pt-0 sm:max-w-[420px]">
              <SheetHeader className="sticky top-0 z-40 -mx-6 bg-surface-elevated/60 p-6 backdrop-blur">
                <SheetTitle>{sheetTitle}</SheetTitle>
                <SheetDescription>{sheetDescription}</SheetDescription>
              </SheetHeader>
              <div className={cn('group/datalist', mobile && '@container/growth')}>
                <SourcesTable
                  data={extendedData}
                  defaultSourceIconUrl={defaultSourceIconUrl}
                  getPeriodText={getPeriodText}
                  mode={mode}
                  range={range}
                />
              </div>
            </SheetContent>
          </Sheet>
        </CardFooter>
      )}
    </Card>
  );
};

export default GrowthSources;
