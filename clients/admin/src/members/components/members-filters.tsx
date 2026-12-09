import { useMobileFilters } from '@tryghost/shade/patterns';
import { METAFIELDS_FIELD_PREFIX } from '@/members/member-fields';
import { keyBelow } from '@/shared/filters';
import React, { useCallback, useMemo } from 'react';
import { type Filter, FilterBar, Filters } from '@tryghost/shade/patterns';
import { cn } from '@tryghost/shade/utils';
import {
  buildOfferOptions,
  fromOfferFilterDisplayValues,
  toOfferFilterDisplayValues,
  useMemberFilterFields,
} from '@/members/use-member-filter-fields';
import {
  useBrowseSettings,
  useEmailTrackClicks,
  useEmailTrackOpens,
  useMembersTrackSources,
  useNewslettersEnabled,
  usePaidMembersEnabled,
} from '@tryghost/admin-x-framework/api/settings';
import { getSiteTimezone } from '@tryghost/admin-x-framework/utils/get-site-timezone';
import { useBrowseNewsletters } from '@tryghost/admin-x-framework/api/newsletters';
import { useBrowseOffers } from '@tryghost/admin-x-framework/api/offers';
import { useCustomFieldDefinitionsIncludingArchived } from '@/shared/member-custom-fields/use-definitions';
import { memberCustomFieldIdentity } from '@tryghost/admin-x-framework/api/member-custom-fields';
import type { MemberCustomField } from '@tryghost/admin-x-framework/api/member-custom-fields';
import {
  useEmailPostValueSource,
  useLabelValueSource,
  usePostResourceValueSource,
  useTierValueSource,
} from '@/shared/filter-sources';
import { useMembersScreen } from '@/members/members-screen-context';
import {
  FilterActionsPlacementContext,
  useFilterActionsPlacement,
} from './filter-actions-placement';

interface MembersFiltersProps {
  mobileBarContainer?: HTMLElement | null;
  filters: Filter[];
  multipleActiveSubscriptionsCount: number;
  onFiltersChange: (filters: Filter[]) => void;
  sheetClear?: { label: string; onSelect: () => void };
  children?: React.ReactNode;
  /** Inside another control: no keyboard shortcut, and no page padding. */
  embedded?: boolean;
  /** Stands in for the trigger while there is no filter. */
  addButton?: React.ReactNode;
}

const EMPTY_OFFERS: typeof buildOfferOptions extends (offers: infer T) => unknown ? T : never = [];
const EMPTY_CUSTOM_FIELDS: MemberCustomField[] = [];
const EMPTY_NEWSLETTERS: NonNullable<
  ReturnType<typeof useBrowseNewsletters>['data']
>['newsletters'] = [];
const NO_KEYS: string[] = [];

// The keys a set of filters names under a given prefix.
//
// Keyed on the keys themselves rather than on the filters holding them, because these feed the
// field catalog, and rebuilding that means rebuilding every field's codec. Editing a filter
// almost never changes which newsletters or custom fields are named, and when it doesn't, this
// hands back the identical array and the catalog is left alone.
function useReferencedKeys(filters: Filter[], prefix: string): string[] {
  const signature = [
    ...new Set(
      filters
        .map((filter) => filter.field)
        .map((field) => keyBelow(field, prefix))
        .filter((name) => name !== null),
    ),
  ]
    .sort()
    .join('\n');

  return useMemo(() => (signature ? signature.split('\n') : NO_KEYS), [signature]);
}

function mapOfferRedemptionFilters(filters: Filter[], mapValues: (values: string[]) => string[]) {
  return filters.map((filter) => {
    if (filter.field !== 'offer_redemptions') {
      return filter;
    }

    return {
      ...filter,
      values: mapValues(filter.values as string[]),
    };
  });
}

const MembersFilters: React.FC<MembersFiltersProps> = ({
  filters,
  mobileBarContainer,
  multipleActiveSubscriptionsCount,
  onFiltersChange,
  sheetClear,
  children,
  embedded = false,
  addButton,
}) => {
  const { data: offersData } = useBrowseOffers({});
  const { data: newslettersData } = useBrowseNewsletters({ searchParams: { limit: '100' } });
  const { data: settingsData } = useBrowseSettings({});

  const settings = settingsData?.settings || [];
  const paidMembersEnabled = usePaidMembersEnabled() === true;
  // Email filters stay visible while settings load; only a settled 'disabled' hides them.
  const emailFiltersEnabled = useNewslettersEnabled() ?? true;
  const membersTrackSources = useMembersTrackSources() === true;
  const emailTrackOpens = useEmailTrackOpens() === true;
  const emailTrackClicks = useEmailTrackClicks() === true;
  const siteTimezone = getSiteTimezone(settings);

  const newsletters = newslettersData?.newsletters ?? EMPTY_NEWSLETTERS;
  const offers = useMemo(() => offersData?.offers ?? EMPTY_OFFERS, [offersData?.offers]);

  const offersOptions = useMemo(() => {
    return buildOfferOptions(offers);
  }, [offers]);
  const hydratedNewsletterSlugs = useReferencedKeys(filters, 'newsletters.');

  const displayFilters = useMemo(() => {
    return mapOfferRedemptionFilters(filters, (values) =>
      toOfferFilterDisplayValues(values, offersOptions),
    );
  }, [filters, offersOptions]);

  const handleFiltersChange = useCallback(
    (newFilters: Filter[]) => {
      onFiltersChange(
        mapOfferRedemptionFilters(newFilters, (values) =>
          fromOfferFilterDisplayValues(values, offersOptions),
        ),
      );
    },
    [onFiltersChange, offersOptions],
  );

  const postValueSource = usePostResourceValueSource();
  const emailValueSource = useEmailPostValueSource();
  const labelValueSource = useLabelValueSource();
  const { valueSource: tierValueSource, hasMultipleTiers } = useTierValueSource();
  // The archived-inclusive browse, fetched eagerly: this is the query the hydration gate
  // in Members waits on once a filter names a custom field, and a pill reaches the URL on
  // the first keystroke — if the gate finds this cache cold it unmounts the whole page to
  // a spinner mid-interaction. A field can only be picked after this has answered, so
  // fetching it here is what keeps that wait confined to fresh page loads. Archived
  // fields ride along so a saved segment on a since-archived field still renders its
  // read-only pill.
  const { data: customFieldsData } = useCustomFieldDefinitionsIncludingArchived();
  const catalogCustomFields = customFieldsData ?? EMPTY_CUSTOM_FIELDS;
  // The picker offers active fields only.
  const customFields = useMemo(
    () => catalogCustomFields.filter((field) => field.status === 'active'),
    [catalogCustomFields],
  );
  const referencedCustomFieldIdentities = useReferencedKeys(filters, METAFIELDS_FIELD_PREFIX);
  const referencedIdentities = useMemo(
    () => new Set(referencedCustomFieldIdentities),
    [referencedCustomFieldIdentities],
  );
  const archivedCustomFields = useMemo(
    () =>
      catalogCustomFields.filter(
        (field) =>
          field.status === 'archived' && referencedIdentities.has(memberCustomFieldIdentity(field)),
      ),
    [catalogCustomFields, referencedIdentities],
  );

  const filterFields = useMemberFilterFields({
    newsletters,
    hydratedNewsletterSlugs,
    hasMultipleTiers,
    paidMembersEnabled,
    emailFiltersEnabled,
    labelValueSource,
    tierValueSource,
    offers,
    multipleActiveSubscriptionsCount,
    postValueSource,
    emailValueSource,
    membersTrackSources,
    emailTrackOpens,
    emailTrackClicks,
    siteTimezone,
    customFields,
    archivedCustomFields,
  });

  const mobile = useMobileFilters();
  const hasFilters = filters.length > 0;

  const hasActions = React.Children.toArray(children).length > 0;
  const actions =
    hasActions && hasFilters ? (
      <FilterActionsPlacementContext.Provider value="bar">
        <FilterBar.Actions data-testid="members-filter-actions" gap="sm">
          {children}
        </FilterBar.Actions>
      </FilterActionsPlacementContext.Provider>
    ) : undefined;

  return (
    <>
      <Filters
        addButton={addButton && !hasFilters ? addButton : <Filters.Trigger />}
        barContainer={mobileBarContainer}
        className={
          mobile || embedded
            ? cn(embedded && hasActions && '[&>button]:order-last')
            : cn('[&>button]:order-last', hasFilters ? 'sm:!pr-40' : 'w-auto')
        }

        clearButton={actions}
        clearButtonText={sheetClear?.label}
        fields={filterFields}
        filters={displayFilters}
        inlineActions={
          hasActions ? (
            <FilterActionsPlacementContext.Provider value="sheet">
              {children}
            </FilterActionsPlacementContext.Provider>
          ) : undefined
        }
        keyboardShortcut={embedded ? undefined : 'f'}
        popoverAlign="start"
        popoverContentClassName="z-[80] w-[280px] [&_[data-slot=command-list]]:max-h-[450px]"
        showClearButton={Boolean(actions)}
        allowMultiple
        showSearchInput
        onChange={handleFiltersChange}
        onClear={sheetClear?.onSelect}
      />
    </>
  );
};

export function ClearFiltersButton() {
  const placement = useFilterActionsPlacement();
  const { filters } = useMembersScreen();

  if (placement === 'sheet') {
    return null;
  }

  return (
    <FilterBar.Action
      className="hidden items-center lg:inline-flex"
      type="button"
      variant="ghost"
      onClick={() => filters.setFilters([])}
    >
      Clear
    </FilterBar.Action>
  );
}

export default MembersFilters;
