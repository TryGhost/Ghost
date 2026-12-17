import {
  AnalyticsSheetContent as SheetContent,
  AnalyticsSheetHeader as SheetHeader,
} from '@/shared/analytics/compact-data-list';
import { mobileAnalyticsViewAll } from '@/shared/analytics/compact-data-list';
import {
  GrowthRow,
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
import { TrafficSectionHeader } from '@/shared/analytics/visitor-table';
import { LucideIcon, cn } from '@tryghost/shade/utils';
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
  currencySymbol?: string;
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
  currencySymbol = '$',
}) => {
  const paidMembersEnabled = usePaidMembersEnabled();
  const admin7Design = useFeatureFlag('admin7Design');
  const mobile = useFeatureFlag('admin7Mobile');

  if (mode === 'growth') {
    const metricWidth = admin7Design ? 'w-[clamp(140px,14vw,176px)]' : 'w-[110px]';
    return (
      <Table
        className={
          admin7Design
            ? 'table-fixed @max-[680px]/growth:block @max-[680px]/growth:[&_tbody]:block'
            : mobile
              ? compactGrowthTable
              : undefined
        }
      >
        <TableHeader
          className={
            admin7Design
              ? '@max-[680px]/growth:hidden'
              : mobile
                ? 'max-lg:@max-[800px]/growth:hidden'
                : undefined
          }
        >
          <TableRow interactive={admin7Design ? false : undefined}>
            <TableHead
              className={admin7Design ? 'h-9' : 'min-w-[320px]'}
              variant={headerStyle === 'table' ? 'default' : 'cardhead'}
            >
              {children}
            </TableHead>
            <TableHead className={cn(metricWidth, 'text-right')}>Free members</TableHead>
            {paidMembersEnabled && (
              <>
                <TableHead className={cn(metricWidth, 'text-right')}>Paid members</TableHead>
                <TableHead className={cn(admin7Design ? metricWidth : 'w-[100px]', 'text-right')}>
                  MRR impact
                </TableHead>
              </>
            )}
          </TableRow>
        </TableHeader>
        <TableBody>
          {data?.map((row) => {
            return (
              <GrowthRow
                key={row.source}
                admin7Design={admin7Design}
                currencySymbol={currencySymbol}
                data={{
                  free_members: row.free_members ?? 0,
                  paid_members: row.paid_members ?? 0,
                  mrr: row.mrr ?? 0,
                }}
                mobile={mobile}
                paidMembersEnabled={paidMembersEnabled}
                source
              >
                <TableCell
                  className={
                    admin7Design
                      ? 'text-md font-medium wrap-anywhere [&_img]:shrink-0 [&_svg]:shrink-0'
                      : mobile
                        ? 'max-lg:@max-[800px]/growth:col-span-full max-lg:@max-[800px]/growth:min-w-0 max-lg:@max-[800px]/growth:p-0 max-lg:@max-[800px]/growth:font-semibold max-lg:@max-[800px]/growth:[overflow-wrap:anywhere] max-lg:@max-[800px]/growth:whitespace-normal'
                        : undefined
                  }
                >
                  {row.linkUrl ? (
                    <a
                      className={cn(
                        'group flex items-center gap-2',
                        !admin7Design && mobile && compactGrowthSource,
                      )}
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
                    <span
                      className={cn(
                        'flex items-center gap-2',
                        !admin7Design && mobile && compactGrowthSource,
                      )}
                    >
                      <SourceIcon
                        defaultSourceIconUrl={defaultSourceIconUrl}
                        displayName={row.displayName}
                        iconSrc={row.iconSrc}
                      />
                      <span>{row.displayName}</span>
                    </span>
                  )}
                </TableCell>
              </GrowthRow>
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
  currencySymbol?: string;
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
  currencySymbol = '$',
  getPeriodText,
  className,
}) => {
  const membersTrackSources = useMembersTrackSources();
  const admin7Design = useFeatureFlag('admin7Design');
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
        admin7Design
          ? '@container/growth min-w-0'
          : 'group/datalist w-full max-w-[calc(100vw-64px)] overflow-x-auto sidebar:max-w-[calc(100vw-64px-280px)]',
        !admin7Design && mobile && '@container/growth max-lg:max-w-full max-lg:overflow-x-visible',
        className,
      )}
      data-testid="top-sources-card"
      variant={admin7Design ? 'plain' : undefined}
    >
      {admin7Design ? (
        <TrafficSectionHeader title={title} />
      ) : (
        (topSources.length <= 0 || mobile) && (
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
        )
      )}
      <CardContent
        className={
          admin7Design
            ? 'border-b-0'
            : mobile
              ? 'max-lg:@max-[400px]/growth:px-4 max-lg:@max-[400px]/growth:pb-4'
              : undefined
        }
      >
        {mode === 'growth' && !membersTrackSources ? (
          <DisabledSourcesIndicator className="py-10" />
        ) : topSources.length > 0 ? (
          <SourcesTable
            currencySymbol={currencySymbol}
            data={topSources}
            defaultSourceIconUrl={defaultSourceIconUrl}
            getPeriodText={getPeriodText}
            headerStyle={admin7Design ? 'table' : 'card'}
            mode={mode}
            range={range}
          >
            {admin7Design ? (
              'Source'
            ) : (
              <CardHeader>
                <CardTitle>{title}</CardTitle>
                <CardDescription>{cardDescription}</CardDescription>
              </CardHeader>
            )}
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
      {extendedData.length > 10 && (!admin7Design || membersTrackSources) && (
        <CardFooter
          className={
            admin7Design
              ? 'pt-3 pb-0'
              : mobile
                ? 'max-lg:@max-[400px]/growth:px-4 max-lg:@max-[400px]/growth:pb-4'
                : undefined
          }
        >
          <Sheet>
            <SheetTrigger asChild>
              <Button
                className={!admin7Design && mobile ? mobileAnalyticsViewAll : undefined}
                variant={admin7Design ? 'ghost' : 'subtle'}
              >
                View all {admin7Design ? <LucideIcon.ArrowRight /> : <LucideIcon.TableOfContents />}
              </Button>
            </SheetTrigger>
            <SheetContent className="overflow-y-auto pt-0 sm:max-w-[420px]">
              <SheetHeader className="sticky top-0 z-40 -mx-6 bg-surface-elevated/60 p-6 backdrop-blur">
                <SheetTitle>{sheetTitle}</SheetTitle>
                <SheetDescription>{sheetDescription}</SheetDescription>
              </SheetHeader>
              <div
                className={cn('group/datalist', (admin7Design || mobile) && '@container/growth')}
              >
                <SourcesTable
                  currencySymbol={currencySymbol}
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
