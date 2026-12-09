import '@/shaping/explorations/exploration-3/base/web-traffic.css';
import '@/shaping/explorations/exploration-3/web-traffic.css';
import DateRangeSelect from '@/shared/analytics/date-range-select';
import LocationsCard from '@/analytics/views/stats/locations/components/locations-card';
import PostAnalyticsContent from '@/posts/analytics/components/post-analytics-content';
import PostAnalyticsHeader from '@/posts/analytics/components/post-analytics-header';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import SourcesCard from '@/shaping/explorations/exploration-3/base/sources-card';
import StatsFilter from '@/shared/analytics/stats-filter';
import WebKPIs from '@/shaping/explorations/exploration-3/base/web-kpis';
import {
  BarChartLoadingIndicator,
  EmptyIndicator,
  NavbarActions,
} from '@tryghost/shade/components';
import { Navigate, useNavigate, useParams, useTinybirdQuery } from '@tryghost/admin-x-framework';
import { type KpiDataItem, getWebKpiValues } from '@/posts/analytics/utils/kpi-helpers';
import { LucideIcon } from '@tryghost/shade/utils';
import { STATS_DEFAULT_SOURCE_ICON_URL, STATS_RANGES } from '@/shared/analytics/constants';
import { createFilter } from '@tryghost/shade/patterns';
import { getAudienceFromFilterValues, getAudienceQueryParam } from '@/shared/analytics/audience';
import {
  formatQueryDate,
  getPeriodText,
  getRangeDates,
  getRangeForStartDate,
} from '@/shared/analytics/chart-helpers';
import {
  useBrowseSettings,
  useWebAnalyticsEnabled,
} from '@tryghost/admin-x-framework/api/settings';
import {
  POST_ANALYTICS_FILTER_FIELDS,
  useFilterParams,
} from '@/shared/analytics/use-filter-params';
import { useAnalyticsData } from '@/shared/analytics/use-analytics-data';
import { usePostAnalytics } from '@/posts/analytics/providers/post-analytics-context';

// EXPLORATION ONLY — never merge (see src/shaping/README.md).
//
// Exploration 3's post Web traffic: the real tab's data (posts/analytics/
// web/web.tsx) laid out as Exploration 3's Analytics Web traffic
// (../web-traffic.tsx), from the same pieces: the open visitor tabs and
// chart, then Sources and Locations as member detail sections (21px
// section-heading over a hairline, 72px apart), Sources with today's bars,
// Locations with the map beside its list. Clicking a source or country
// filters the tab and leaves the page where it is.

// The last data loaded, kept up while a new filter loads, so the page
// doesn't drop to skeletons (as ../web-traffic.tsx)
const useLastLoaded = <T,>(data: T | null): T | null => {
  // Kept in state, set while rendering (React's way of storing a value
  // from a previous render), not a ref, which rendering can't read
  const [last, setLast] = useState(data);
  if (data && data !== last) {
    setLast(data);
  }
  return data ?? last;
};

const PostWeb: React.FC = () => {
  const navigate = useNavigate();
  const { postId } = useParams();
  const { statsConfig, isLoading: isConfigLoading, site } = useAnalyticsData();
  const { range, setRange, post, isPostLoading } = usePostAnalytics();
  const { data: settingsData } = useBrowseSettings();
  const webAnalyticsEnabled = useWebAnalyticsEnabled();

  const { filters: analyticsFilters, setFilters: setAnalyticsFilters } = useFilterParams({
    supportedFields: POST_ANALYTICS_FILTER_FIELDS,
    trackingSource: 'post-analytics',
  });

  const audience = useMemo(() => {
    const audienceFilter = analyticsFilters.find((f) => f.field === 'audience');
    return getAudienceFromFilterValues(audienceFilter?.values as string[] | undefined);
  }, [analyticsFilters]);

  // As the real tab: an email-only post has no web traffic
  useEffect(() => {
    if (!isPostLoading && post?.email_only) {
      navigate(`/posts/analytics/${postId}`);
    }
  }, [isPostLoading, post?.email_only, navigate, postId]);

  // As the real tab: the range, clamped to the post's age
  const chartRange = useMemo(() => {
    if (!post?.published_at) {
      return STATS_RANGES.allTime.value;
    }
    const calculatedRange = getRangeForStartDate(post.published_at);
    const { startDate: rangeStart, endDate: rangeEnd } = getRangeDates(range);
    const rangeInDays = rangeEnd.diff(rangeStart, 'days') + 1;
    return rangeInDays > calculatedRange ? calculatedRange : range;
  }, [post?.published_at, range]);

  const { startDate, endDate, timezone } = getRangeDates(chartRange);

  const filterParams = useMemo(() => {
    const params: Record<string, string> = {};
    analyticsFilters.forEach((filter) => {
      const values = filter.values;
      if (filter.field === 'audience') {
        return;
      }
      const hasValue = values && values.length > 0 && values[0] !== null && values[0] !== undefined;
      const isEmptySourceFilter = filter.field === 'source' && values?.[0] === '';
      if (hasValue && (values[0] !== '' || isEmptySourceFilter)) {
        params[filter.field] = String(values[0]);
      }
    });
    return params;
  }, [analyticsFilters]);

  // Applies the clicked source's or country's filter, leaving the page where
  // it is (the real tab scrolls to the top)
  const handleFilterClick = useCallback(
    (field: string, value: string) => {
      setAnalyticsFilters((prevFilters) => {
        const existingFilter = prevFilters.find((f) => f.field === field);
        if (existingFilter) {
          return prevFilters.map((f) => (f.field === field ? { ...f, values: [value] } : f));
        }
        return [...prevFilters, createFilter(field, 'is', [value])];
      });
    },
    [setAnalyticsFilters],
  );

  const params = useMemo(
    () => ({
      site_uuid: statsConfig?.id || '',
      date_from: formatQueryDate(startDate),
      date_to: formatQueryDate(endDate),
      timezone: timezone,
      member_status: getAudienceQueryParam(audience),
      post_uuid: !isPostLoading && post?.uuid ? post.uuid : '',
      ...filterParams,
    }),
    [isPostLoading, post, statsConfig?.id, startDate, endDate, timezone, audience, filterParams],
  );

  const kpiQuery = useTinybirdQuery({ endpoint: 'api_kpis', statsConfig, params });
  const locationsQuery = useTinybirdQuery({ endpoint: 'api_top_locations', statsConfig, params });
  const sourcesQuery = useTinybirdQuery({ endpoint: 'api_top_sources', statsConfig, params });
  const kpiData = useLastLoaded(kpiQuery.data);
  const locationsData = useLastLoaded(locationsQuery.data);
  const sourcesData = useLastLoaded(sourcesQuery.data);

  const totalSourcesVisits = useMemo(
    () => (sourcesData ?? []).reduce((sum, source) => sum + Number(source.visits || 0), 0),
    [sourcesData],
  );

  // Skeletons only on the first load; after that the last data stays up
  const isPageLoading = isConfigLoading || isPostLoading || (kpiQuery.loading && !kpiData);
  const kpiValues = getWebKpiValues(kpiData as unknown as KpiDataItem[] | null);
  const hasFilters = analyticsFilters.length > 0;

  // As the real tab: with web analytics off, a direct link goes to Overview
  if (settingsData?.settings && !webAnalyticsEnabled) {
    return <Navigate to={`/posts/analytics/${postId}`} replace />;
  }

  return (
    <>
      <PostAnalyticsHeader currentTab="Web">
        {hasFilters && (
          <NavbarActions>
            <DateRangeSelect range={range} onRangeChange={setRange} />
          </NavbarActions>
        )}
        <NavbarActions
          className={`${hasFilters ? 'mt-0! [grid-area:subactions] lg:mt-[25px]!' : '[grid-area:actions]'}`}
        >
          <StatsFilter
            filters={analyticsFilters}
            postUuid={post?.uuid}
            range={range}
            onChange={setAnalyticsFilters}
          />
          {!hasFilters && <DateRangeSelect range={range} onRangeChange={setRange} />}
        </NavbarActions>
      </PostAnalyticsHeader>
      <PostAnalyticsContent className="pt-11">
        {isPageLoading ? (
          <div className="flex size-full items-center justify-center">
            <BarChartLoadingIndicator />
          </div>
        ) : kpiData && kpiData.length !== 0 && kpiValues.visits !== '0' ? (
          <div className="web-open-layout exploration-3-web flex flex-col gap-18 [--text-section-heading:var(--text-section-heading-lg)]">
            <WebKPIs data={kpiData as KpiDataItem[] | null} isLoading={false} range={chartRange} />
            {/* data-breakdown titles Locations "Locations"
                (base/web-traffic.css) */}
            <div className="flex flex-col gap-18" data-breakdown>
              <SourcesCard
                data={sourcesData}
                defaultSourceIconUrl={STATS_DEFAULT_SOURCE_ICON_URL}
                isLoading={sourcesQuery.loading && !sourcesData}
                limit={6}
                range={chartRange}
                siteIcon={site.icon}
                siteUrl={site.url}
                totalVisitors={totalSourcesVisits}
                bars
                onSourceClick={(source) => handleFilterClick('source', source)}
              />
              <LocationsCard
                data={locationsData}
                isLoading={locationsQuery.loading && !locationsData}
                range={chartRange}
                onLocationClick={(location) => handleFilterClick('location', location)}
              />
            </div>
          </div>
        ) : (
          <div className="grow">
            <EmptyIndicator
              className="h-full"
              description="Try adjusting filters to see more data."
              title={`No visitors ${getPeriodText(range)}`}
            >
              <LucideIcon.Globe strokeWidth={1.5} />
            </EmptyIndicator>
          </div>
        )}
      </PostAnalyticsContent>
    </>
  );
};

export default PostWeb;
