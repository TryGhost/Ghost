import { cn } from '@tryghost/shade/utils';
import { useFeatureFlag } from '@tryghost/admin-x-framework/hooks';
import { mobileAnalyticsViewAll } from '@/shared/analytics/compact-data-list';
import {
  AnalyticsDataList as DataList,
  AnalyticsDataListBody as DataListBody,
  AnalyticsDataListBar as DataListBar,
  AnalyticsDataListRow as DataListRow,
  AnalyticsDataListItemContent as DataListItemContent,
  AnalyticsDataListItemValue as DataListItemValue,
  AnalyticsSheetContent as SheetContent,
  AnalyticsSheetHeader as SheetHeader,
} from '@/shared/analytics/compact-data-list';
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
  DataListHead,
  DataListHeader,
  DataListItemValueAbs,
  DataListItemValuePerc,
  Sheet,
  SheetDescription,
  SheetTitle,
  SheetTrigger,
  SkeletonTable,
} from '@tryghost/shade/components';
import { HTable } from '@tryghost/shade/primitives';
import { LucideIcon, formatNumber, formatPercentage } from '@tryghost/shade/utils';
import { getPeriodText } from '@/shared/analytics/chart-helpers';
import { usePostAnalytics } from '@/posts/analytics/providers/post-analytics-context';

// Default source icon URL - apps can override this
const DEFAULT_SOURCE_ICON_URL = 'https://www.google.com/s2/favicons?domain=ghost.org&sz=64';

interface SourcesTableProps {
  data: ProcessedSourceData[] | null;
  range?: number;
  defaultSourceIconUrl?: string;
  dataTableHeader: boolean;
  onSourceClick?: (source: string) => void;
}

export const SourcesTable: React.FC<SourcesTableProps> = ({
  dataTableHeader,
  data,
  defaultSourceIconUrl = DEFAULT_SOURCE_ICON_URL,
  onSourceClick,
}) => {
  const mobile = useFeatureFlag('admin7Mobile');
  return (
    <DataList>
      {dataTableHeader && (
        <DataListHeader>
          <DataListHead>Source</DataListHead>
          <DataListHead>Visitors</DataListHead>
        </DataListHeader>
      )}
      <DataListBody>
        {data?.map((row) => {
          const isClickable = !!onSourceClick;
          const sourceId = row.source
            ? row.source.toLowerCase().replace(/[^a-z0-9]/g, '-')
            : 'direct';
          return (
            <DataListRow
              key={row.source}
              className={`group/row ${isClickable ? 'cursor-pointer' : ''}`}
              data-testid={`source-row-${sourceId}`}
              onClick={isClickable ? () => onSourceClick(row.source) : undefined}
            >
              <DataListBar
                style={{
                  width: `${row.percentage ? Math.round(row.percentage * 100) : 0}%`,
                }}
              />
              <DataListItemContent className="group-hover/datalist:max-w-[calc(100%-140px)]">
                <div className="flex items-center space-x-4 overflow-hidden">
                  <div className="truncate font-medium">
                    {row.linkUrl && !onSourceClick ? (
                      <a
                        className={cn(
                          'group/link flex items-center gap-2',
                          mobile &&
                            'max-lg:@max-[800px]/traffic:items-start max-lg:@max-[800px]/traffic:gap-1.5 max-lg:@max-[800px]/traffic:[&>img]:mt-[calc((1lh-1rem)/2-3px)] max-lg:@max-[800px]/traffic:[&>svg]:mt-[calc((1lh-1rem)/2-3px)]',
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
                        <span className="group-hover/link:underline">{row.displayName}</span>
                      </a>
                    ) : (
                      <span
                        className={cn(
                          'flex items-center gap-2',
                          mobile &&
                            'max-lg:@max-[800px]/traffic:items-start max-lg:@max-[800px]/traffic:gap-1.5 max-lg:@max-[800px]/traffic:[&>img]:mt-[calc((1lh-1rem)/2-3px)] max-lg:@max-[800px]/traffic:[&>svg]:mt-[calc((1lh-1rem)/2-3px)]',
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
                  </div>
                </div>
              </DataListItemContent>
              <DataListItemValue>
                <DataListItemValueAbs>{formatNumber(row.visits)}</DataListItemValueAbs>
                <DataListItemValuePerc>
                  {formatPercentage(row.percentage || 0)}
                </DataListItemValuePerc>
              </DataListItemValue>
            </DataListRow>
          );
        })}
      </DataListBody>
    </DataList>
  );
};

interface SourcesCardProps {
  title?: string;
  description?: string;
  data: BaseSourceData[] | null;
  range?: number;
  totalVisitors?: number;
  siteUrl?: string;
  siteIcon?: string;
  defaultSourceIconUrl?: string;
  getPeriodText?: (range: number) => string;
  tableOnly?: boolean;
  topSourcesLimit?: number;
  onSourceClick?: (source: string) => void;
}

export const Sources: React.FC<SourcesCardProps> = ({
  data,
  range = 30,
  totalVisitors = 0,
  siteUrl,
  siteIcon,
  defaultSourceIconUrl = DEFAULT_SOURCE_ICON_URL,
  tableOnly = false,
  topSourcesLimit = 10,
  onSourceClick,
}) => {
  const mobile = useFeatureFlag('admin7Mobile');
  const { isPostLoading } = usePostAnalytics();

  // Process and group sources data with pre-computed icons and display values
  const processedData = React.useMemo(() => {
    return processSources({
      data,
      mode: 'visits',
      siteUrl,
      siteIcon,
      defaultSourceIconUrl,
    });
  }, [data, siteUrl, siteIcon, defaultSourceIconUrl]);

  // Extend processed data with percentage values for visits mode
  const extendedData = React.useMemo(() => {
    return extendSourcesWithPercentages({
      processedData,
      totalVisitors,
      mode: 'visits',
    });
  }, [processedData, totalVisitors]);

  const topSources = extendedData.slice(0, topSourcesLimit);

  // Generate title and description based on mode and range
  const cardTitle = 'Top sources';
  const cardDescription = `How readers found this post ${range && ` ${getPeriodText(range)}`}`;

  if (tableOnly) {
    const limitedData = extendedData.slice(0, topSourcesLimit);
    const hasMore = extendedData.length > topSourcesLimit;

    return (
      <div>
        <SourcesTable
          data={limitedData}
          dataTableHeader={false}
          defaultSourceIconUrl={defaultSourceIconUrl}
          range={range}
          onSourceClick={onSourceClick}
        />
        {hasMore && (
          <div className="mt-4">
            <Sheet>
              <SheetTrigger asChild>
                <Button
                  className={cn(
                    'w-full',
                    mobile && mobileAnalyticsViewAll,
                    mobile && 'max-sm:w-auto',
                  )}
                  size="sm"
                  variant="subtle"
                >
                  View all ({formatNumber(extendedData.length)}) <LucideIcon.ArrowRight size={14} />
                </Button>
              </SheetTrigger>
              <SheetContent className="overflow-y-auto pt-0 sm:max-w-[480px]">
                <SheetHeader className="sticky top-0 z-40 -mx-6 bg-surface-elevated/60 p-6 backdrop-blur">
                  <SheetTitle>{cardTitle}</SheetTitle>
                  <SheetDescription>{cardDescription}</SheetDescription>
                </SheetHeader>
                <div className="group/datalist">
                  <SourcesTable
                    data={extendedData}
                    dataTableHeader={true}
                    defaultSourceIconUrl={defaultSourceIconUrl}
                    range={range}
                    onSourceClick={onSourceClick}
                  />
                </div>
              </SheetContent>
            </Sheet>
          </div>
        )}
      </div>
    );
  }

  const isLoading = isPostLoading;

  return (
    <Card className="group/datalist" data-testid="top-sources-card">
      <div
        className={cn(
          'flex items-center justify-between p-6',
          mobile && 'max-sm:items-start max-sm:gap-3 max-sm:p-4',
        )}
      >
        <CardHeader className="p-0">
          <CardTitle>{cardTitle}</CardTitle>
          <CardDescription className={mobile ? 'max-sm:text-pretty' : undefined}>
            {cardDescription}
          </CardDescription>
        </CardHeader>
        <HTable className={cn('mr-2', mobile && 'max-sm:hidden')}>Visitors</HTable>
      </div>
      <CardContent className={cn('overflow-hidden', mobile && 'max-sm:px-4 max-sm:pb-4')}>
        <div className="h-[1px] w-full bg-border" />
        {isLoading ? (
          <SkeletonTable lines={5} />
        ) : topSources.length > 0 ? (
          <SourcesTable
            data={topSources}
            dataTableHeader={false}
            defaultSourceIconUrl={defaultSourceIconUrl}
            range={range}
            onSourceClick={onSourceClick}
          />
        ) : (
          <div className="py-20 text-center text-sm text-gray-700">No sources data available.</div>
        )}
      </CardContent>
      {extendedData.length > 10 && (
        <CardFooter className={mobile ? 'max-sm:px-4 max-sm:pb-4' : undefined}>
          <Sheet>
            <SheetTrigger asChild>
              <Button className={mobile ? mobileAnalyticsViewAll : undefined} variant="subtle">
                View all <LucideIcon.TableOfContents />
              </Button>
            </SheetTrigger>
            <SheetContent className="overflow-y-auto pt-0 sm:max-w-[420px]">
              <SheetHeader className="sticky top-0 z-40 -mx-6 bg-surface-elevated/60 p-6 backdrop-blur">
                <SheetTitle>{cardTitle}</SheetTitle>
                <SheetDescription>{cardDescription}</SheetDescription>
              </SheetHeader>
              <div className="group/datalist">
                <SourcesTable
                  data={extendedData}
                  dataTableHeader={true}
                  defaultSourceIconUrl={defaultSourceIconUrl}
                  range={range}
                  onSourceClick={onSourceClick}
                />
              </div>
            </SheetContent>
          </Sheet>
        </CardFooter>
      )}
    </Card>
  );
};

export default Sources;
