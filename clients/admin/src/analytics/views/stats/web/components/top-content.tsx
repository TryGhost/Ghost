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
  Tabs,
  TabsList,
  TabsTrigger,
} from '@tryghost/shade/components';
import {
  CONTENT_TYPES,
  type ContentType,
  getContentDescription,
  getContentTitle,
} from '@/analytics/utils/content-helpers';
import { LucideIcon, formatNumber, formatPercentage } from '@tryghost/shade/utils';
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
  data: UnifiedContentData[] | null;
  range: number;
  contentType: ContentType;
  tableHeader: boolean;
}

const TopContentTable: React.FC<TopContentTableProps> = ({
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
          // Only make posts clickable (not pages), since there's no analytics route for pages
          const isClickable = row.post_id && row.post_type === 'post';
          const clickHandler = isClickable
            ? getClickHandler(row.pathname, row.post_id, site.url || '', navigate, row.post_type)
            : () => {};

          return (
            <DataListRow
              key={row.pathname}
              className={`group/row ${isClickable && 'hover:cursor-pointer'}`}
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
                    className={`truncate font-medium ${isClickable ? 'group-hover/row:underline' : ''}`}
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
  range: number;
  totalVisitors: number;
  audience: number;
  filterParams?: Record<string, string>;
}

const TopContent: React.FC<TopContentProps> = ({
  range,
  totalVisitors,
  audience,
  filterParams = {},
}) => {
  const mobile = useFeatureFlag('admin7Mobile');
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

  return (
    <Card className="group/datalist" data-testid="top-content-card">
      <div
        className={cn(
          'flex items-center justify-between gap-6 px-6 pt-6 pb-5',
          mobile && 'max-sm:items-start max-sm:gap-3 max-sm:p-4',
        )}
      >
        <CardHeader className="p-0">
          <CardTitle>{getContentTitle(selectedContentType)}</CardTitle>
          <CardDescription className={mobile ? 'max-sm:text-pretty' : undefined}>
            {getContentDescription(selectedContentType, range, getPeriodText)}
          </CardDescription>
        </CardHeader>
      </div>
      <CardContent className={cn('overflow-hidden', mobile && 'max-sm:px-4 max-sm:pb-4')}>
        <div
          className={cn(
            'mb-2 flex items-center justify-between',
            mobile && 'max-sm:flex-wrap max-sm:gap-2',
          )}
        >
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
          <div
            className={cn(
              'column-label text-xs font-medium tracking-wide text-muted-foreground uppercase',
              mobile && 'max-sm:ml-auto',
            )}
          >
            Visitors
          </div>
        </div>
        <Separator />
        {isLoading ? (
          <SkeletonTable className="mt-3" />
        ) : topContent.length > 0 ? (
          <TopContentTable
            contentType={selectedContentType}
            data={topContent}
            range={range}
            tableHeader={false}
          />
        ) : (
          <EmptyIndicator className="w-full py-20" title={`No visitors ${getPeriodText(range)}`}>
            <LucideIcon.FileText strokeWidth={1.5} />
          </EmptyIndicator>
        )}
      </CardContent>

      {transformedData && transformedData.length > 6 && (
        <CardFooter className={mobile ? 'max-sm:px-4 max-sm:pb-4' : undefined}>
          <Sheet>
            <SheetTrigger asChild>
              <Button className={mobile ? mobileAnalyticsViewAll : undefined} variant="subtle">
                View all <LucideIcon.TableOfContents />
              </Button>
            </SheetTrigger>
            <SheetContent className="overflow-y-auto pt-0 sm:max-w-[420px]">
              <SheetHeader className="sticky top-0 z-40 -mx-6 bg-surface-elevated/60 p-6 backdrop-blur">
                <SheetTitle>Top content</SheetTitle>
                <SheetDescription>
                  {getContentDescription(selectedContentType, range, getPeriodText)}
                </SheetDescription>
              </SheetHeader>
              <div className="group/datalist">
                <TopContentTable
                  contentType={selectedContentType}
                  data={transformedData}
                  range={range}
                  tableHeader={true}
                />
              </div>
            </SheetContent>
          </Sheet>
        </CardFooter>
      )}
    </Card>
  );
};

export default TopContent;
