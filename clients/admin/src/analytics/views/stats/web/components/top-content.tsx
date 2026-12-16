import { ContentTypeMenu } from '@/analytics/views/stats/components/content-type-menu';
import { TrafficCard } from '@/shared/analytics/traffic-card';
import { VisitorRow, VisitorTable } from '@/shared/analytics/visitor-table';
import {
  AnalyticsDataList as DataList,
  AnalyticsDataListBar as DataListBar,
  AnalyticsDataListRow as DataListRow,
  AnalyticsDataListItemContent as DataListItemContent,
  AnalyticsDataListItemValue as DataListItemValue,
} from '@/shared/analytics/compact-data-list';
import {
  DataListHead,
  DataListHeader,
  DataListItemValueAbs,
  DataListItemValuePerc,
  EmptyIndicator,
  SkeletonTable,
  Tabs,
  TabsList,
  TabsTrigger,
  DataListBody,
} from '@tryghost/shade/components';
import {
  CONTENT_TYPES,
  type ContentType,
  getContentDescription,
  getContentMenuTitle,
  getContentTitle,
} from '@/analytics/utils/content-helpers';
import { cn, LucideIcon, formatNumber, formatPercentage } from '@tryghost/shade/utils';
import { getAudienceQueryParam } from '@/shared/analytics/audience';
import { getClickHandler } from '@/analytics/utils/url-helpers';
import { formatQueryDate, getPeriodText, getRangeDates } from '@/shared/analytics/chart-helpers';
import { useAnalyticsData } from '@/shared/analytics/use-analytics-data';
import { useMemo, useState } from 'react';
import { useNavigate } from '@tryghost/admin-x-framework';
import { useTopContent } from '@tryghost/admin-x-framework/api/stats';

// Unified data structure for content
interface UnifiedContentData {
  pathname: string;
  title: string;
  visits: number;
  percentage?: number;
  post_uuid?: string;
  post_id?: string;
  post_type?: string;
  url_exists?: boolean;
}

interface TopContentTableProps {
  admin7Design: boolean;
  data: UnifiedContentData[] | null;
  contentType: ContentType;
  tableHeader: boolean;
}

const TopContentTable: React.FC<TopContentTableProps> = ({
  admin7Design,
  tableHeader = false,
  data,
  contentType,
}) => {
  const navigate = useNavigate();
  const { site } = useAnalyticsData();

  const getTableHeader = () => {
    switch (contentType) {
      case CONTENT_TYPES.POSTS:
        return 'Posts';
      case CONTENT_TYPES.PAGES:
        return 'Pages';
      default:
        return 'Posts & pages';
    }
  };

  // Pages have no post analytics route.
  const getPostAction = (row: UnifiedContentData) =>
    row.post_id && row.post_type === 'post'
      ? getClickHandler(row.pathname, row.post_id, site.url || '', navigate, row.post_type)
      : undefined;

  if (admin7Design) {
    return (
      <VisitorTable label={getTableHeader()}>
        {data?.map((row) => (
          <VisitorRow
            key={row.pathname}
            name={row.title}
            percentage={row.percentage ?? 0}
            visits={Number(row.visits)}
            onClick={getPostAction(row)}
          />
        ))}
      </VisitorTable>
    );
  }

  return (
    <DataList>
      {tableHeader && (
        <DataListHeader>
          <DataListHead>{getTableHeader()}</DataListHead>
          <DataListHead>Visitors</DataListHead>
        </DataListHeader>
      )}
      <DataListBody>
        {data?.map((row: UnifiedContentData) => {
          const clickHandler = getPostAction(row);

          return (
            <DataListRow
              key={row.pathname}
              className={cn('group/row', clickHandler && 'hover:cursor-pointer')}
              onClick={clickHandler}
            >
              <DataListBar
                style={{
                  width: `${row.percentage ? Math.round(row.percentage * 100) : 0}%`,
                }}
              />
              <DataListItemContent className="group-hover/datalist:max-w-[calc(100%-140px)]">
                <div className="flex items-center space-x-2 overflow-hidden">
                  <div
                    className={`truncate font-medium ${clickHandler ? 'group-hover/row:underline' : ''}`}
                  >
                    {row.title}
                  </div>
                </div>
              </DataListItemContent>
              <DataListItemValue>
                <DataListItemValueAbs>{formatNumber(Number(row.visits))}</DataListItemValueAbs>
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

interface TopContentProps {
  admin7Design: boolean;
  range: number;
  totalVisitors: number;
  audience: number;
  filterParams?: Record<string, string>;
}

const TopContent: React.FC<TopContentProps> = ({
  admin7Design,
  range,
  totalVisitors,
  audience,
  filterParams = {},
}) => {
  const { startDate, endDate, timezone } = getRangeDates(range);
  const [selectedContentType, setSelectedContentType] = useState<ContentType>(
    CONTENT_TYPES.POSTS_AND_PAGES,
  );

  // Prepare query parameters based on selected content type
  const queryParams = useMemo(() => {
    const params: Record<string, string> = {
      date_from: formatQueryDate(startDate),
      date_to: formatQueryDate(endDate),
      member_status: getAudienceQueryParam(audience),
      ...filterParams,
    };

    if (timezone) {
      params.timezone = timezone;
    }

    // Add post_type filter based on selected content type
    if (selectedContentType === CONTENT_TYPES.POSTS) {
      params.post_type = 'post';
    } else if (selectedContentType === CONTENT_TYPES.PAGES) {
      params.post_type = 'page';
    }
    // For POSTS_AND_PAGES, don't add post_type filter to get both

    return params;
  }, [startDate, endDate, timezone, audience, selectedContentType, filterParams]);

  // Get filtered content data
  const { data: topContentData, isLoading } = useTopContent({
    searchParams: queryParams,
  });

  // Transform data for display
  const transformedData = useMemo((): UnifiedContentData[] | null => {
    const data = topContentData?.stats || null;
    if (!data) {
      return null;
    }

    return data.map((item) => ({
      pathname: item.pathname,
      title: item.title || item.pathname,
      visits: item.visits,
      percentage: totalVisitors > 0 ? Number(item.visits) / totalVisitors : 0,
      post_uuid: item.post_uuid,
      post_id: item.post_id,
      post_type: item.post_type,
      url_exists: item.url_exists,
    }));
  }, [topContentData, totalVisitors]);

  const topContent = transformedData?.slice(0, 6) || [];

  const contentFilter = admin7Design ? (
    <ContentTypeMenu
      includeSources={false}
      value={selectedContentType}
      onValueChange={setSelectedContentType}
    />
  ) : (
    <Tabs
      defaultValue={selectedContentType}
      variant="button-sm"
      onValueChange={(value: string) => {
        setSelectedContentType(value as ContentType);
      }}
    >
      <TabsList>
        <TabsTrigger value={CONTENT_TYPES.POSTS_AND_PAGES}>Posts & pages</TabsTrigger>
        <TabsTrigger value={CONTENT_TYPES.POSTS}>Posts</TabsTrigger>
        <TabsTrigger value={CONTENT_TYPES.PAGES}>Pages</TabsTrigger>
      </TabsList>
    </Tabs>
  );

  const tableProps = { admin7Design, contentType: selectedContentType };
  return (
    <TrafficCard
      admin7Design={admin7Design}
      contentFilter={contentFilter}
      description={getContentDescription(selectedContentType, range, getPeriodText)}
      fullTable={
        transformedData &&
        transformedData.length > 6 && (
          <TopContentTable {...tableProps} data={transformedData} tableHeader />
        )
      }
      sheetTitle={admin7Design ? getContentMenuTitle(selectedContentType) : 'Top content'}
      testId="top-content-card"
      title={getContentTitle(selectedContentType)}
    >
      {isLoading ? (
        <SkeletonTable className="mt-3" />
      ) : topContent.length > 0 ? (
        <TopContentTable {...tableProps} data={topContent} tableHeader={false} />
      ) : (
        <EmptyIndicator className="w-full py-20" title={`No visitors ${getPeriodText(range)}`}>
          <LucideIcon.FileText strokeWidth={1.5} />
        </EmptyIndicator>
      )}
    </TrafficCard>
  );
};

export default TopContent;
