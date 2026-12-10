import { buildMemberFields } from '@/members/member-filter-catalog';
import { isPredicateEnabled, serializeMemberFilters } from '@/members/member-filter-query';
import { useCustomFieldDefinitionsIncludingArchived } from '@/shared/member-custom-fields/use-definitions';
import { useBrowseNewsletters } from '@tryghost/admin-x-framework/api/newsletters';
import type { Segment } from '@tryghost/admin-x-framework/api/segments';
import { useBrowseSettings } from '@tryghost/admin-x-framework/api/settings';
import { getSiteTimezone } from '@tryghost/admin-x-framework/utils/get-site-timezone';
import type { Filter } from '@tryghost/shade/patterns';
import { useMemo, useState } from 'react';
import { useCreateSegment } from './use-create-segment';

const NAME_MISSING = 'Enter a name for the segment';
const FILTERS_MISSING = 'Add a filter to choose who is in the segment';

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

  return { filters, setFilters, filter, completeFilters, customFields, timezone };
}

interface SegmentBuilderOptions {
  onCreated: (segment: Segment) => void;
  onDone: () => void;
}

/** A segment being made: its conditions, its name and the save. */
export function useSegmentBuilder({ onCreated, onDone }: SegmentBuilderOptions) {
  const conditions = useDraftConditions();
  const [name, setName] = useState('');
  const [nameError, setNameError] = useState('');
  const [missedFilters, setMissedFilters] = useState(false);
  const { create, isPending } = useCreateSegment(onCreated);
  // Shown once a save finds no filters, until there are some.
  const filterError = missedFilters && !conditions.filter ? FILTERS_MISSING : '';

  const save = async () => {
    if (isPending) {
      return;
    }
    const trimmedName = name.trim();
    setMissedFilters(!conditions.filter);
    if (!trimmedName) {
      setNameError(NAME_MISSING);
    }
    if (!trimmedName || !conditions.filter) {
      return;
    }
    const error = await create(trimmedName, conditions.filter);
    if (error) {
      setNameError(error);
    } else {
      onDone();
    }
  };

  return {
    conditions,
    name,
    setName: (next: string) => {
      setName(next);
      setNameError('');
    },
    nameError,
    filterError,
    isPending,
    hasError: Boolean(nameError || filterError),
    isDirty: Boolean(name) || conditions.filters.length > 0,
    save,
  };
}

export type SegmentBuilder = ReturnType<typeof useSegmentBuilder>;
