import { type Filter } from '@tryghost/shade/patterns';
import { canReadMemberFilter } from '@/members/member-filter-catalog';
import { hasTimezoneSensitiveMemberFilter } from '@/members/member-filter-query';
import { useCallback, useEffect, useMemo } from 'react';
import { useNavigate, useSearchParams } from '@tryghost/admin-x-framework';
import { useMemberFilterDraft } from './use-member-filter-draft';
import type { CustomFieldDefinition } from '@/members/custom-fields/filter-fields';
import type { NewsletterDefinition } from '@/members/newsletter-filter-fields';

interface SetFiltersOptions {
  replace?: boolean;
}

export interface UseMembersFilterStateReturn {
  filters: Filter[];
  nql: string | undefined;
  listFilter: string | undefined;
  isDraft: boolean;
  search: string;
  setFilters: (filters: Filter[], options?: SetFiltersOptions) => void;
  setSearch: (search: string, options?: SetFiltersOptions) => void;
  clearFilters: (options?: SetFiltersOptions) => void;
  clearAll: (options?: SetFiltersOptions) => void;
  hasFilterOrSearch: boolean;
}

/** What a filter may depend on before it can be read for what it says. */
export interface MemberFilterPrerequisites {
  /** Settings carry the site timezone, which is what a date in a filter is relative to. */
  hasResolvedSettings: boolean;
  isLoadingSettings?: boolean;
  /** The site's own newsletters and custom fields. Undefined until they arrive. */
  newsletters?: readonly NewsletterDefinition[];
  customFields?: readonly CustomFieldDefinition[];
}

/**
 * Whether the page should wait before touching the filter at all.
 *
 * A filter can only be read for what it says once everything it leans on has arrived. The site's
 * timezone decides which day a date means; the site's own definitions decide that a custom field
 * holds dates rather than text. Read one early and the parts that cannot be understood yet are
 * simply not there, so the page answers a wider question than was asked — and, on the next write,
 * replaces what the publisher wrote with that wider version.
 *
 * The page therefore waits, rather than each place that reads or writes a filter remembering to
 * check. Waiting is only ever for what this particular filter names: one that mentions no
 * newsletter does not wait for newsletters, and one with no date does not wait for the timezone.
 */
export function shouldDelayMembersFilterHydration(
  filterParam: string | undefined,
  {
    hasResolvedSettings,
    isLoadingSettings = !hasResolvedSettings,
    newsletters,
    customFields,
  }: MemberFilterPrerequisites,
): boolean {
  if (!filterParam) {
    return false;
  }

  const waitingForTimezone =
    isLoadingSettings && !hasResolvedSettings && hasTimezoneSensitiveMemberFilter(filterParam);

  return waitingForTimezone || !canReadMemberFilter(filterParam, { newsletters, customFields });
}

function toSearchParams(
  baseSearchParams: URLSearchParams,
  filter: string | undefined,
  search: string,
): URLSearchParams {
  const params = new URLSearchParams(baseSearchParams);

  params.delete('filter');
  params.delete('search');

  if (filter !== undefined) {
    params.set('filter', filter);
  }

  if (search) {
    params.set('search', search);
  }

  return params;
}

export function useMembersFilterState(
  timezone: string,
  newsletters?: readonly NewsletterDefinition[],
  customFields?: readonly CustomFieldDefinition[],
  segmentFilter?: string,
): UseMembersFilterStateReturn {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const filterParam = searchParams.get('filter') ?? undefined;
  const search = searchParams.get('search') ?? '';
  const isViewingSegment = segmentFilter !== undefined && filterParam === undefined;
  const {
    filters,
    nql,
    normalizedFilter,
    normalize,
    setFilters: setDraftFilters,
  } = useMemberFilterDraft(
    isViewingSegment ? segmentFilter : filterParam,
    timezone,
    newsletters,
    customFields,
  );
  const segmentNql = useMemo(
    () => (segmentFilter === undefined ? undefined : normalize(segmentFilter)),
    [normalize, segmentFilter],
  );
  const toUrlFilter = useCallback(
    (filter: string | undefined) => {
      if (segmentFilter === undefined) {
        return filter || undefined;
      }
      return filter !== undefined && filter === segmentNql ? undefined : (filter ?? '');
    },
    [segmentFilter, segmentNql],
  );

  useEffect(() => {
    const urlFilter = toUrlFilter(normalizedFilter);
    const isCanonical =
      segmentFilter === undefined
        ? (filterParam ?? '') === (urlFilter ?? '')
        : filterParam === urlFilter;
    if (!isViewingSegment && !isCanonical) {
      setSearchParams(toSearchParams(searchParams, urlFilter, search), {
        replace: true,
      });
    }
  }, [
    filterParam,
    isViewingSegment,
    normalizedFilter,
    search,
    searchParams,
    segmentFilter,
    setSearchParams,
    toUrlFilter,
  ]);

  const setFilters = useCallback(
    (nextFilters: Filter[], { replace = true }: SetFiltersOptions = {}) => {
      const nextNql = setDraftFilters(nextFilters);
      setSearchParams(toSearchParams(searchParams, toUrlFilter(nextNql), search), { replace });
    },
    [search, searchParams, setDraftFilters, setSearchParams, toUrlFilter],
  );

  const setSearch = useCallback(
    (nextSearch: string, { replace = true }: SetFiltersOptions = {}) => {
      const filter = isViewingSegment ? undefined : toUrlFilter(nql);
      setSearchParams(toSearchParams(searchParams, filter, nextSearch), { replace });
    },
    [isViewingSegment, nql, searchParams, setSearchParams, toUrlFilter],
  );

  const clearFilters = useCallback(
    (options: SetFiltersOptions = {}) => setFilters([], options),
    [setFilters],
  );

  const clearAll = useCallback(
    ({ replace = true }: SetFiltersOptions = {}) => {
      if (segmentFilter !== undefined) {
        navigate('/members', { replace });
        return;
      }
      setDraftFilters([]);
      setSearchParams(toSearchParams(searchParams, undefined, ''), { replace });
    },
    [navigate, searchParams, segmentFilter, setDraftFilters, setSearchParams],
  );

  const listFilter = isViewingSegment ? segmentFilter : nql;

  return {
    filters,
    nql,
    listFilter,
    isDraft: filterParam !== undefined,
    search,
    setFilters,
    setSearch,
    clearFilters,
    clearAll,
    hasFilterOrSearch: Boolean(listFilter) || search.length > 0,
  };
}
