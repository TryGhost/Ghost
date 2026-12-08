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
  EmptyIndicator,
  Separator,
  Sheet,
  SheetDescription,
  SheetTitle,
  SheetTrigger,
  SkeletonTable,
} from '@tryghost/shade/components';
import { LucideIcon, formatNumber, formatPercentage } from '@tryghost/shade/utils';
import { getPeriodText } from '@/shared/analytics/chart-helpers';

// Default source icon URL - apps can override this
const DEFAULT_SOURCE_ICON_URL = 'https://www.google.com/s2/favicons?domain=ghost.org&sz=64';

interface SourcesTableProps {
  data: ProcessedSourceData[] | null;
  range?: number;
  defaultSourceIconUrl?: string;
  tableHeader: boolean;
  onSourceClick?: (source: string) => void;
}

const SourcesTable: React.FC<SourcesTableProps> = ({
  tableHeader,
  data,
  defaultSourceIconUrl = DEFAULT_SOURCE_ICON_URL,
  onSourceClick,
}) => {
  const handleRowClick = (row: ProcessedSourceData) => {
    if (onSourceClick) {
      // Pass empty string for "Direct" traffic, otherwise use the source value
      onSourceClick(row.isDirectTraffic ? '' : row.source);
    }
  };

  const mobile = useFeatureFlag('admin7Mobile');
  return (
    <DataList>
      {tableHeader && (
        <DataListHeader>
          <DataListHead>Source</DataListHead>
          <DataListHead>Visitors</DataListHead>
        </DataListHeader>
      )}
      <DataListBody>
        {data?.map((row) => {
          return (
            <DataListRow
              key={row.source}
              className={
                onSourceClick
                  ? 'group/row cursor-pointer transition-colors hover:bg-accent/50'
                  : 'group/row'
              }
              data-testid={`source-row-${row.isDirectTraffic ? 'direct' : row.source}`}
              onClick={onSourceClick ? () => handleRowClick(row) : undefined}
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
                        onClick={(e) => e.stopPropagation()}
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
  data: BaseSourceData[] | null;
  range?: number;
  totalVisitors?: number;
  siteUrl?: string;
  siteIcon?: string;
  defaultSourceIconUrl?: string;
  isLoading: boolean;
  onSourceClick?: (source: string) => void;
}

export const SourcesCard: React.FC<SourcesCardProps> = ({
  data,
  range = 30,
  totalVisitors = 0,
  siteUrl,
  siteIcon,
  defaultSourceIconUrl = DEFAULT_SOURCE_ICON_URL,
  isLoading,
  onSourceClick,
}) => {
  const mobile = useFeatureFlag('admin7Mobile');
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

  const topSources = extendedData.slice(0, 6);

  // Generate description based on mode and range
  const title = 'Top sources';
  const description = `How readers found your ${range ? 'site' : 'post'} ${getPeriodText(range)}`;

  return (
    <Card className="group/datalist" data-testid="top-sources-card">
      <div
        className={cn(
          'flex items-center justify-between gap-6 px-6 pt-6 pb-5',
          mobile && 'max-sm:items-start max-sm:gap-3 max-sm:p-4',
        )}
      >
        <CardHeader className="p-0">
          <CardTitle>{title}</CardTitle>
          <CardDescription className={mobile ? 'max-sm:text-pretty' : undefined}>
            {description}
          </CardDescription>
        </CardHeader>
      </div>
      <CardContent className={cn('overflow-hidden', mobile && 'max-sm:px-4 max-sm:pb-4')}>
        <div className="mb-2 flex h-6 items-center justify-between">
          <div className="column-label text-xs font-medium tracking-wide text-muted-foreground uppercase">
            Source
          </div>
          <div className="column-label text-xs font-medium tracking-wide text-muted-foreground uppercase">
            Visitors
          </div>
        </div>
        <Separator />
        {isLoading && !data ? (
          <SkeletonTable className="mt-3" />
        ) : topSources.length > 0 ? (
          <SourcesTable
            data={topSources}
            defaultSourceIconUrl={defaultSourceIconUrl}
            range={range}
            tableHeader={false}
            onSourceClick={onSourceClick}
          />
        ) : (
          <EmptyIndicator className="w-full py-20" title={`No visitors ${getPeriodText(range)}`}>
            <LucideIcon.Globe strokeWidth={1.5} />
          </EmptyIndicator>
        )}
      </CardContent>
      {extendedData.length > 6 && (
        <CardFooter className={mobile ? 'max-sm:px-4 max-sm:pb-4' : undefined}>
          <Sheet>
            <SheetTrigger asChild>
              <Button className={mobile ? mobileAnalyticsViewAll : undefined} variant="subtle">
                View all <LucideIcon.TableOfContents />
              </Button>
            </SheetTrigger>
            <SheetContent className="overflow-y-auto pt-0 sm:max-w-[420px]">
              <SheetHeader className="sticky top-0 z-40 -mx-6 bg-surface-elevated/60 p-6 backdrop-blur">
                <SheetTitle>{title}</SheetTitle>
                <SheetDescription>{description}</SheetDescription>
              </SheetHeader>
              <div className="group/datalist">
                <SourcesTable
                  data={extendedData}
                  defaultSourceIconUrl={defaultSourceIconUrl}
                  range={range}
                  tableHeader={true}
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

export default SourcesCard;
