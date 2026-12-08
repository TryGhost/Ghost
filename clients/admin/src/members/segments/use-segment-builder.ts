import { buildMemberFields } from '@/members/member-filter-catalog';
import {
  isPredicateEnabled,
  parseMemberFilter,
  serializeMemberFilters,
} from '@/members/member-filter-query';
import { useCustomFieldDefinitionsIncludingArchived } from '@/shared/member-custom-fields/use-definitions';
import { useBrowseNewsletters } from '@tryghost/admin-x-framework/api/newsletters';
import type { Segment } from '@tryghost/admin-x-framework/api/segments';
import { useBrowseSettings } from '@tryghost/admin-x-framework/api/settings';
import { getSiteTimezone } from '@tryghost/admin-x-framework/utils/get-site-timezone';
import type { Filter } from '@tryghost/shade/patterns';
import { useMemo, useState } from 'react';
import type { SegmentSuggestion } from './segment-suggestions';
import { useSaveSegment } from './use-save-segment';

/** The members screen's filters, kept in the component's own state rather than the URL. */
function useDraftConditions() {
  const { data: settingsData } = useBrowseSettings({});
  const { data: newslettersData } = useBrowseNewsletters({ searchParams: { limit: '100' } });
  const { data: customFields } = useCustomFieldDefinitionsIncludingArchived();
  const timezone = getSiteTimezone(settingsData?.settings ?? []);
  const newsletters = newslettersData?.newsletters;
  const fields = useMemo(
    () => buildMemberFields({ newsletters, customFields }),
    [newsletters, customFields],
  );
  const [filters, setFilters] = useState<Filter[]>([]);
  const completeFilters = useMemo(
    () => filters.filter((predicate) => isPredicateEnabled(predicate, fields)),
    [filters, fields],
  );
  const filter = useMemo(
    () => serializeMemberFilters(completeFilters, timezone, fields),
    [completeFilters, timezone, fields],
  );

  return {
    filters,
    setFilters,
    filter,
    completeFilters,
    customFields,
    timezone,
    /** Replaces the conditions with those of a filter, such as a suggestion's. */
    startFrom: (nql: string) =>
      setFilters(
        parseMemberFilter(nql, timezone, fields).filter((predicate) =>
          isPredicateEnabled(predicate, fields),
        ),
      ),
  };
}

interface SegmentBuilderOptions {
  onCreated?: (segment: Segment) => void;
  onDone: () => void;
}

export function useSegmentBuilder({ onCreated, onDone }: SegmentBuilderOptions) {
  const conditions = useDraftConditions();
  const draft = useSaveSegment(onCreated);
  const filterError = draft.filterError(conditions.filter);
  // A name a suggestion filled in is the suggestion's until it is edited.
  const [suggestedName, setSuggestedName] = useState<string | null>(null);
  const nameIsSuggested = suggestedName !== null && draft.name === suggestedName;

  const save = async () => {
    if (await draft.save(conditions.filter)) {
      onDone();
    }
  };

  return {
    conditions,
    draft,
    filterError,
    hasError: Boolean(draft.error || filterError),
    isDirty: Boolean(draft.name) || conditions.filters.length > 0,
    save,
    /** Starts from a suggestion: its filters, and its name unless one is typed already. */
    pick: (suggestion: SegmentSuggestion) => {
      conditions.startFrom(suggestion.filter);
      if (!draft.name.trim() || nameIsSuggested) {
        draft.setName(suggestion.name);
        setSuggestedName(suggestion.name);
      }
    },
    /** Changes the filters. Cleared, they take a suggestion's name with them. */
    setFilters: (filters: Filter[]) => {
      conditions.setFilters(filters);
      if (filters.length === 0 && nameIsSuggested) {
        draft.setName('');
        setSuggestedName(null);
      }
    },
  };
}

export type SegmentBuilder = ReturnType<typeof useSegmentBuilder>;
