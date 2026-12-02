import { type Filter } from '@tryghost/shade/patterns';
import { canReadMemberFilter } from '@/members/member-filter-catalog';
import { hasTimezoneSensitiveMemberFilter } from '@/members/member-filter-query';
import { useCallback, useEffect } from 'react';
import { useSearchParams } from '@tryghost/admin-x-framework';
import { useMemberFilterDraft } from './use-member-filter-draft';
import type { CustomFieldDefinition } from '@/members/custom-fields/filter-fields';
import type { NewsletterDefinition } from '@/members/newsletter-filter-fields';

interface SetFiltersOptions {
  replace?: boolean;
}

export interface UseMembersFilterStateReturn {
  filters: Filter[];
  nql: string | undefined;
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

  if (filter) {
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
): UseMembersFilterStateReturn {
  const [searchParams, setSearchParams] = useSearchParams();
  const filterParam = searchParams.get('filter') ?? undefined;
  const search = searchParams.get('search') ?? '';
  const {
    filters,
    nql,
    normalizedFilter,
    setFilters: setDraftFilters,
  } = useMemberFilterDraft(filterParam, timezone, newsletters, customFields);

  useEffect(() => {
    if ((filterParam ?? '') !== (normalizedFilter ?? '')) {
      setSearchParams(toSearchParams(searchParams, normalizedFilter, search), { replace: true });
    }
  }, [filterParam, normalizedFilter, search, searchParams, setSearchParams]);

  const setFilters = useCallback(
    (nextFilters: Filter[], { replace = true }: SetFiltersOptions = {}) => {
      const nextNql = setDraftFilters(nextFilters);
      setSearchParams(toSearchParams(searchParams, nextNql, search), { replace });
    },
    [search, searchParams, setDraftFilters, setSearchParams],
  );

  const setSearch = useCallback(
    (nextSearch: string, { replace = true }: SetFiltersOptions = {}) => {
      setSearchParams(toSearchParams(searchParams, nql, nextSearch), { replace });
    },
    [nql, searchParams, setSearchParams],
  );

  const clearFilters = useCallback(
    (options: SetFiltersOptions = {}) => setFilters([], options),
    [setFilters],
  );

  const clearAll = useCallback(
    ({ replace = true }: SetFiltersOptions = {}) => {
      setDraftFilters([]);
      setSearchParams(toSearchParams(searchParams, undefined, ''), { replace });
    },
    [searchParams, setDraftFilters, setSearchParams],
  );

  return {
    filters,
    nql,
    search,
    setFilters,
    setSearch,
    clearFilters,
    clearAll,
    hasFilterOrSearch: Boolean(nql) || search.length > 0,
  };
}
