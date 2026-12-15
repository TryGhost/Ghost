import { type Filter } from '@tryghost/shade/patterns';
import { buildMemberFields } from '@/members/member-filter-catalog';
import {
  isPredicateEnabled,
  parseMemberFilter,
  serializeMemberFilters,
} from '@/members/member-filter-query';
import { useCallback, useMemo, useState } from 'react';
import type { CustomFieldDefinition } from '@/members/custom-fields/filter-fields';
import type { MemberFields } from '@/members/member-filter-catalog';
import type { NewsletterDefinition } from '@/members/newsletter-filter-fields';

export interface MemberFilterDraft {
  filters: Filter[];
  nql: string | undefined;
  normalizedFilter: string | undefined;
  normalize: (filter: string | undefined) => string | undefined;
  setFilters: (filters: Filter[]) => string | undefined;
}

interface DraftState {
  source: string | undefined;
  filters: Filter[];
}

function getEnabledFilters(filters: Filter[], fields: MemberFields): Filter[] {
  return filters.filter((predicate) => isPredicateEnabled(predicate, fields));
}

export function useMemberFilterDraft(
  filter: string | undefined,
  timezone: string,
  newsletters?: readonly NewsletterDefinition[],
  customFields?: readonly CustomFieldDefinition[],
): MemberFilterDraft {
  const fields = useMemo(
    () => buildMemberFields({ newsletters, customFields }),
    [newsletters, customFields],
  );
  const parse = useCallback(
    (source: string | undefined) =>
      getEnabledFilters(parseMemberFilter(source, timezone, fields), fields),
    [timezone, fields],
  );
  const serialize = useCallback(
    (filters: Filter[]) =>
      serializeMemberFilters(getEnabledFilters(filters, fields), timezone, fields),
    [timezone, fields],
  );

  const [draft, setDraft] = useState<DraftState>(() => ({
    source: filter,
    filters: parse(filter),
  }));
  const nql = useMemo(() => serialize(draft.filters), [serialize, draft.filters]);
  const normalize = useCallback(
    (source: string | undefined) => serialize(parse(source)),
    [serialize, parse],
  );
  const normalizedFilter = useMemo(() => normalize(filter), [normalize, filter]);

  if (filter !== draft.source) {
    const isOwnChange = (filter ?? '') === (nql ?? '');
    setDraft({ source: filter, filters: isOwnChange ? draft.filters : parse(filter) });
  }

  const setFilters = useCallback(
    (filters: Filter[]) => {
      setDraft((current) => ({ ...current, filters }));
      return serialize(filters);
    },
    [serialize],
  );

  return { filters: draft.filters, nql, normalizedFilter, normalize, setFilters };
}
