import '@/shaping/explorations/exploration-1/web-traffic.css';
import './web-traffic.css';
import DateRangeSelect from '@/analytics/views/stats/components/date-range-select';
import LocationsCard from '@/analytics/views/stats/locations/components/locations-card';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import SourcesCard from '@/shaping/explorations/exploration-1/sources-card';
import StatsFilter from '@/shared/analytics/stats-filter';
import StatsHeader from '@/analytics/views/stats/layout/stats-header';
import StatsLayout from '@/analytics/views/stats/layout/stats-layout';
import StatsView from '@/analytics/views/stats/layout/stats-view';
import TopContent from '@/shaping/explorations/exploration-1/top-content';
import WebKPIs from '@/shaping/explorations/exploration-1/web-kpis';
import type { KpiDataItem } from '@/analytics/views/stats/web/components/web-kpis';
import { NavbarActions } from '@tryghost/shade/components';
import { useTinybirdQuery } from '@tryghost/admin-x-framework';
import { STATS_DEFAULT_SOURCE_ICON_URL } from '@/shared/analytics/constants';
import { CONTENT_TYPES } from '@/analytics/utils/content-helpers';
import { createFilter } from '@tryghost/shade/patterns';
import { formatQueryDate, getRangeDates } from '@/shared/analytics/chart-helpers';
import { getAudienceFromFilterValues, getAudienceQueryParam } from '@/shared/analytics/audience';
import { ANALYTICS_FILTER_FIELDS, useFilterParams } from '@/shared/analytics/use-filter-params';
import { useAnalytics } from '@/analytics/providers/analytics-context';
import { useAnalyticsData } from '@/shared/analytics/use-analytics-data';

// EXPLORATION ONLY — never merge (see src/shaping/README.md).
//
// Exploration 3, Web traffic: Exploration 1's (exploration-1/web-traffic.tsx)
// in member detail's section style (members/detail/member-detail.tsx): each
// list a section, titled in the 21px section-heading over a hairline, 72px
// between sections, and labels in stat-label's 13px secondary text
// (web-traffic.css).

// The nearest ancestor that scrolls (Admin's main column)
const getScrollParent = (element: Element | null): HTMLElement | null => {
  let node = element?.parentElement ?? null;
  while (node) {
    const { overflowY } = getComputedStyle(node);
    if (/auto|scroll/.test(overflowY) && node.scrollHeight > node.clientHeight) {
      return node;
    }
    node = node.parentElement;
  }
  return null;
};

// The last data loaded, kept up while the next loads: a new filter is a new
// query with nothing in it yet, and its skeletons would shorten the page,
// pull the scroll position up and move what was clicked
const useLastLoaded = <T,>(data: T | null): T | null => {
  // Kept in state, set while rendering (React's way of storing a value
  // from a previous render), not a ref, which rendering can't read
  const [last, setLast] = useState(data);
  if (data && data !== last) {
    setLast(data);
  }
  return data ?? last;
};

const WebOpenLayout: React.FC = () => {
  const { range } = useAnalytics();
  const { statsConfig, isLoading: isConfigLoading, site } = useAnalyticsData();
  const { startDate, endDate, timezone } = getRangeDates(range);

  const { filters: analyticsFilters, setFilters: setAnalyticsFilters } = useFilterParams({
    supportedFields: ANALYTICS_FILTER_FIELDS,
    trackingSource: 'stats',
  });

  const audience = useMemo(() => {
    const audienceFilter = analyticsFilters.find((f) => f.field === 'audience');
    return getAudienceFromFilterValues(audienceFilter?.values as string[] | undefined);
  }, [analyticsFilters]);

  // As web.tsx: filters to Tinybird params
  const filterParams = useMemo(() => {
    const params: Record<string, string> = {};
    analyticsFilters.forEach((filter) => {
      const fieldKey = filter.field;
      const values = filter.values;
      if (fieldKey === 'audience') {
        return;
      }
      const hasValue = values && values.length > 0 && values[0] !== null && values[0] !== undefined;
      const isEmptySourceFilter = fieldKey === 'source' && values?.[0] === '';
      if (hasValue && (values[0] !== '' || isEmptySourceFilter)) {
        const value = String(values[0]);
        if (fieldKey === 'post') {
          if (value.startsWith('/')) {
            params.pathname = value;
          } else {
            params.post_uuid = value;
          }
        } else {
          params[fieldKey] = value;
        }
      }
    });
    return params;
  }, [analyticsFilters]);

  // Applies the clicked source's or country's filter and leaves the page
  // where it is (today's Web traffic scrolls to the top). The header is
  // sticky, not fixed, so it keeps its place in the page: the filter row it
  // gains pushes everything under it down. Chrome sometimes scrolls to make
  // up for it, Safari never does, so the page scrolls by the header's growth
  // itself (with the browser's own make-up turned off, so it isn't doubled)
  const headerHeightBeforeFilter = useRef<number | null>(null);

  useEffect(() => {
    const scroller = getScrollParent(document.querySelector('[data-analytics-header]'));
    if (!scroller) {
      return;
    }
    scroller.style.overflowAnchor = 'none';
    return () => {
      scroller.style.overflowAnchor = '';
    };
  }, []);

  useLayoutEffect(() => {
    const before = headerHeightBeforeFilter.current;
    headerHeightBeforeFilter.current = null;
    const header = document.querySelector('[data-analytics-header]');
    const scroller = getScrollParent(header);
    if (before === null || !header || !scroller) {
      return;
    }
    scroller.scrollTop += header.getBoundingClientRect().height - before;
  }, [analyticsFilters]);

  const handleFilterClick = useCallback(
    (field: string, value: string) => {
      const header = document.querySelector('[data-analytics-header]');
      headerHeightBeforeFilter.current = header ? header.getBoundingClientRect().height : null;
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
      ...filterParams,
    }),
    [statsConfig?.id, startDate, endDate, timezone, audience, filterParams],
  );

  const kpiQuery = useTinybirdQuery({
    endpoint: 'api_kpis',
    statsConfig,
    params,
  });
  const sourcesQuery = useTinybirdQuery({
    endpoint: 'api_top_sources',
    statsConfig,
    params,
  });
  const locationsQuery = useTinybirdQuery({
    endpoint: 'api_top_locations',
    statsConfig,
    params,
  });
  const kpiData = useLastLoaded(kpiQuery.data);
  const sourcesData = useLastLoaded(sourcesQuery.data);
  const locationsData = useLastLoaded(locationsQuery.data);
  const kpiLoading = kpiQuery.loading && !kpiData;
  const isSourcesLoading = sourcesQuery.loading && !sourcesData;
  const isLocationsLoading = locationsQuery.loading && !locationsData;

  const totalVisitors = kpiData?.length
    ? kpiData.reduce((sum, item) => sum + Number(item.visits), 0)
    : 0;
  const hasFilters = analyticsFilters.length > 0;

  return (
    <StatsLayout>
      <StatsHeader>
        {hasFilters && (
          <NavbarActions>
            <DateRangeSelect />
          </NavbarActions>
        )}
        <NavbarActions
          className={`${hasFilters ? 'mt-0! [grid-area:subactions] lg:mt-[25px]!' : '[grid-area:actions]'}`}
        >
          <StatsFilter
            filters={analyticsFilters}
            range={range}
            showPostField
            onChange={setAnalyticsFilters}
          />
          {!hasFilters && <DateRangeSelect />}
        </NavbarActions>
      </StatsHeader>
      <StatsView isLoading={isConfigLoading} loadingComponent={<></>}>
        <div className="web-open-layout exploration-3-web flex flex-col gap-18 [--text-section-heading:var(--text-section-heading-lg)]">
          <WebKPIs data={kpiData as KpiDataItem[] | null} isLoading={kpiLoading} range={range} />
          {/* Each list is a section of its own, as member detail's: its
              title in the 21px section-heading over a hairline
              (web-traffic.css), 72px between sections, no rules between
              them. Member detail's columns: Posts fills the space, down the
              height of the other two, its titles on one line, truncated; Pages
              and Sources stacked in a 320px column on the right, as wide as
              member detail's sidebar (Engagement). A vertical hairline
              between them, 40px either side. Then Locations on its own row,
              its list 320px wide too, the map in the rest. data-breakdown titles Locations "Locations"
              (exploration-1/web-traffic.css). */}
          <div className="flex flex-col gap-18" data-breakdown>
            <div className="flex flex-col gap-18 lg:flex-row lg:gap-0">
              <div className="min-w-0 lg:flex-1 lg:border-r lg:border-border lg:pr-10">
                <TopContent
                  audience={audience}
                  contentType={CONTENT_TYPES.POSTS}
                  filterParams={filterParams}
                  limit={9}
                  range={range}
                  title="Posts"
                  totalVisitors={totalVisitors}
                  bars
                />
              </div>
              {/* 360px: the 320px column plus its 40px left of the hairline */}
              <div className="flex shrink-0 flex-col gap-18 lg:w-90 lg:pl-10">
                <TopContent
                  audience={audience}
                  contentType={CONTENT_TYPES.PAGES}
                  filterParams={filterParams}
                  limit={3}
                  range={range}
                  title="Pages"
                  totalVisitors={totalVisitors}
                  bars
                />
                <SourcesCard
                  data={sourcesData}
                  defaultSourceIconUrl={STATS_DEFAULT_SOURCE_ICON_URL}
                  isLoading={isSourcesLoading}
                  limit={3}
                  range={range}
                  siteIcon={site.icon}
                  siteUrl={site.url}
                  totalVisitors={totalVisitors}
                  bars
                  onSourceClick={(source) => handleFilterClick('source', source)}
                />
              </div>
            </div>
            <LocationsCard
              data={locationsData}
              isLoading={isLocationsLoading}
              range={range}
              onLocationClick={(location) => handleFilterClick('location', location)}
            />
          </div>
        </div>
      </StatsView>
    </StatsLayout>
  );
};

export default WebOpenLayout;
