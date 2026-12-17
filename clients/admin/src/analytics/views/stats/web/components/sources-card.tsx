import { TrafficCard } from '@/shared/analytics/traffic-card';
import { VisitorRow, VisitorTable } from '@/shared/analytics/visitor-table';
import { useFeatureFlag } from '@tryghost/admin-x-framework/hooks';
import {
  AnalyticsDataList as DataList,
  AnalyticsDataListBar as DataListBar,
  AnalyticsDataListRow as DataListRow,
  AnalyticsDataListItemContent as DataListItemContent,
  AnalyticsDataListItemValue as DataListItemValue,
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
  DataListHead,
  DataListHeader,
  DataListItemValueAbs,
  DataListItemValuePerc,
  EmptyIndicator,
  SkeletonTable,
  DataListBody,
} from '@tryghost/shade/components';
import { cn, LucideIcon, formatNumber, formatPercentage } from '@tryghost/shade/utils';
import { getPeriodText } from '@/shared/analytics/chart-helpers';

// Default source icon URL - apps can override this
const DEFAULT_SOURCE_ICON_URL = 'https://www.google.com/s2/favicons?domain=ghost.org&sz=64';

interface SourcesTableProps {
  admin7Design: boolean;
  data: ProcessedSourceData[] | null;
  defaultSourceIconUrl?: string;
  tableHeader: boolean;
  onSourceClick?: (source: string) => void;
}

const SourcesTable: React.FC<SourcesTableProps> = ({
  admin7Design,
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
  if (admin7Design) {
    return (
      <VisitorTable label="Source">
        {data?.map((row) => (
          <VisitorRow
            key={row.source}
            href={onSourceClick ? undefined : row.linkUrl}
            icon={
              <SourceIcon
                defaultSourceIconUrl={defaultSourceIconUrl}
                displayName={row.displayName}
                iconSrc={row.iconSrc}
              />
            }
            name={row.displayName}
            percentage={row.percentage ?? 0}
            testId={`source-row-${row.isDirectTraffic ? 'direct' : row.source}`}
            visits={row.visits}
            onClick={onSourceClick ? () => handleRowClick(row) : undefined}
          />
        ))}
      </VisitorTable>
    );
  }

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
  admin7Design: boolean;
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
  admin7Design,
  data,
  range = 30,
  totalVisitors = 0,
  siteUrl,
  siteIcon,
  defaultSourceIconUrl = DEFAULT_SOURCE_ICON_URL,
  isLoading,
  onSourceClick,
}) => {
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

  const tableProps = { admin7Design, defaultSourceIconUrl, onSourceClick };
  return (
    <TrafficCard
      admin7Design={admin7Design}
      description={description}
      fullTable={
        extendedData.length > 6 && <SourcesTable {...tableProps} data={extendedData} tableHeader />
      }
      testId="top-sources-card"
      title={title}
    >
      {isLoading && !data ? (
        <SkeletonTable className="mt-3" />
      ) : topSources.length > 0 ? (
        <SourcesTable {...tableProps} data={topSources} tableHeader={false} />
      ) : (
        <EmptyIndicator className="w-full py-20" title={`No visitors ${getPeriodText(range)}`}>
          <LucideIcon.Globe strokeWidth={1.5} />
        </EmptyIndicator>
      )}
    </TrafficCard>
  );
};

export default SourcesCard;
