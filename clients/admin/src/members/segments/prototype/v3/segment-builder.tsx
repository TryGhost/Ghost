import MembersFilters from '@/members/components/members-filters';
import { MEMBER_VIEW_NAME_MAX_LENGTH } from '@/members/hooks/use-member-views';
import { buildMemberFields } from '@/members/member-filter-catalog';
import {
  isPredicateEnabled,
  parseMemberFilter,
  serializeMemberFilters,
} from '@/members/member-filter-query';
import { useCustomFieldDefinitionsIncludingArchived } from '@/shared/member-custom-fields/use-definitions';
import type { Member } from '@tryghost/admin-x-framework/api/members';
import { useBrowseNewsletters } from '@tryghost/admin-x-framework/api/newsletters';
import type { Segment } from '@tryghost/admin-x-framework/api/segments';
import { useBrowseSettings } from '@tryghost/admin-x-framework/api/settings';
import { getSiteTimezone } from '@tryghost/admin-x-framework/utils/get-site-timezone';
import {
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyIndicator,
  Field,
  FieldError,
  FieldGroup,
  Input,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@tryghost/shade/components';
import { type Filter, FilterBar } from '@tryghost/shade/patterns';
import { Inline, Text } from '@tryghost/shade/primitives';
import { LucideIcon, cn, formatNumber } from '@tryghost/shade/utils';
import { type RefObject, useId, useMemo, useState } from 'react';
import { formatMemberName } from '@/members/member-format';
import { type SegmentSuggestion, useNewSuggestions } from '@/members/segments/segment-suggestions';
import { useMatchingMembers } from '@/members/segments/prototype/fake-results';
import { useSaveSegment } from '@/members/segments/use-save-segment';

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
  const filter = useMemo(
    () =>
      serializeMemberFilters(
        filters.filter((predicate) => isPredicateEnabled(predicate, fields)),
        timezone,
        fields,
      ),
    [filters, timezone, fields],
  );

  return {
    filters,
    setFilters,
    filter,
    /** Replaces the conditions with those of a filter, such as a suggestion's. */
    startFrom: (nql: string) =>
      setFilters(
        parseMemberFilter(nql, timezone, fields).filter((predicate) =>
          isPredicateEnabled(predicate, fields),
        ),
      ),
  };
}

const STATUS_LABELS: Record<Member['status'], string> = {
  free: 'Free',
  paid: 'Paid',
  comped: 'Complimentary',
  gift: 'Gift',
};

/** The count of members the filter matches, and the newest of them. */
function MembersPreview({ filter }: { filter?: string }) {
  const { members, total, isLoading } = useMatchingMembers(filter);

  return (
    <div
      className="flex min-h-40 grow basis-0 flex-col overflow-x-hidden overflow-y-auto"
      data-testid="segment-builder-preview"
    >
      <Table className="table-fixed">
        <TableHeader className="sticky top-0 z-10 bg-surface-elevated-2">
          <TableRow className="border-b-0" interactive={false}>
            <TableHead className="h-auto pt-0 pb-2 pl-0" scope="col">
              <Inline gap="sm">
                <span className="section-heading text-base font-semibold text-foreground normal-case">
                  Matching members
                </span>
                {filter && !isLoading && (
                  <span className="font-mono text-[length:var(--text-control)] font-normal tracking-normal text-muted-foreground tabular-nums">
                    {formatNumber(total)}
                  </span>
                )}
              </Inline>
            </TableHead>
            <TableHead className="h-auto w-28 p-0" scope="col">
              <span className="sr-only">Status</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {isLoading &&
            Array.from({ length: 8 }, (_, index) => (
              <TableRow key={index} className="border-b-0" interactive={false}>
                <TableCell className="py-2 pl-0">
                  <Skeleton className="h-3 w-40" />
                </TableCell>
                <TableCell className="py-2 pr-0">
                  <Skeleton className="ml-auto h-3 w-12" />
                </TableCell>
              </TableRow>
            ))}
          {members.map((member) => (
            <TableRow key={member.id} className="border-b-0" interactive={false}>
              <TableCell className="py-2 pl-0">
                <span className="block truncate font-medium">{formatMemberName(member)}</span>
              </TableCell>
              <TableCell className="py-2 pr-0 text-right">{STATUS_LABELS[member.status]}</TableCell>
            </TableRow>
          ))}
          {total > members.length && (
            <TableRow className="border-b-0" interactive={false}>
              <TableCell className="px-0" colSpan={2}>
                <Text as="span" size="sm" tone="secondary">
                  and {formatNumber(total - members.length)} more
                </Text>
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
      {!isLoading && members.length === 0 && (
        <EmptyIndicator
          className="grow"
          title={filter ? 'No members match these filters' : 'Add filters to see matches'}
        >
          <LucideIcon.Users />
        </EmptyIndicator>
      )}
    </div>
  );
}

interface SegmentBuilderOptions {
  onCreated?: (segment: Segment) => void;
  onDone: () => void;
}

function useSegmentBuilder({ onCreated, onDone }: SegmentBuilderOptions) {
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

type SegmentBuilder = ReturnType<typeof useSegmentBuilder>;

interface SegmentBuilderFormProps {
  builder: SegmentBuilder;
  suggestions?: SegmentSuggestion[];
}

const NO_SUGGESTIONS: SegmentSuggestion[] = [];

function SegmentBuilderForm({
  builder,
  suggestions: offered = NO_SUGGESTIONS,
}: SegmentBuilderFormProps) {
  const suggestions = useNewSuggestions(offered);
  const nameId = useId();
  const filtersId = useId();
  const { conditions, draft, filterError, save } = builder;
  const hasFilters = conditions.filters.length > 0;

  return (
    <FieldGroup className="gap-6">
      <Field data-invalid={Boolean(draft.error) || undefined}>
        <label className="section-heading text-base font-semibold" htmlFor={nameId}>
          Segment name
        </label>
        <Input
          aria-invalid={Boolean(draft.error) || undefined}
          autoComplete="off"
          id={nameId}
          maxLength={MEMBER_VIEW_NAME_MAX_LENGTH}
          value={draft.name}
          onChange={(event) => draft.setName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void save();
            }
          }}
        />
        {draft.error && <FieldError>{draft.error}</FieldError>}
      </Field>
      <Field
        aria-labelledby={filtersId}
        className="relative"
        data-invalid={Boolean(filterError) || undefined}
      >
        <h3 className="section-heading text-base font-semibold" id={filtersId}>
          Conditions
        </h3>
        {/* On the label's line, as a filter can be as wide as the bar. */}
        {hasFilters && (
          <Button
            className="absolute -top-1 right-0 w-auto!"
            size="sm"
            type="button"
            variant="ghost"
            onClick={() => builder.setFilters([])}
          >
            Clear
          </Button>
        )}
        <FilterBar className="mt-0 [&_[data-slot=filter-item]]:max-w-full [&_[data-slot=filter-item]]:overflow-x-auto">
          <MembersFilters
            addButton={
              <Button data-slot="filters-add" size="sm" type="button" variant="ghost">
                <LucideIcon.Plus />
                Add filter
              </Button>
            }
            filters={conditions.filters}
            multipleActiveSubscriptionsCount={0}
            embedded
            onFiltersChange={builder.setFilters}
          />
        </FilterBar>
        {filterError && <FieldError>{filterError}</FieldError>}
      </Field>
      {suggestions.length > 0 && (
        // Closed, it gives back the gap the group puts above it.
        <div
          ref={(element) => {
            if (element) {
              element.inert = hasFilters;
            }
          }}
          aria-hidden={hasFilters}
          className={cn(
            'grid transition-[grid-template-rows,margin,opacity] duration-200 ease-out motion-reduce:transition-none',
            hasFilters ? '-mt-6 grid-rows-[0fr] opacity-0' : 'grid-rows-[1fr]',
          )}
        >
          {/* Padded so it doesn't clip a focused chip's ring. */}
          <div className="-m-1 overflow-hidden p-1">
            <Inline
              aria-label="Suggested filters"
              data-testid="segment-suggestions"
              gap="sm"
              role="group"
              wrap
            >
              {suggestions.map((suggestion) => (
                <Button
                  key={suggestion.name}
                  className="text-muted-foreground"
                  size="sm"
                  type="button"
                  variant="outline"
                  onClick={() => builder.pick(suggestion)}
                >
                  {suggestion.name}
                </Button>
              ))}
            </Inline>
          </div>
        </div>
      )}
    </FieldGroup>
  );
}

interface SegmentBuilderDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** What has focus once the dialog closes. */
  returnFocusRef: RefObject<HTMLElement>;
  /** Segments to start from, offered while there is no filter. */
  suggestions?: SegmentSuggestion[];
  onCreated?: (segment: Segment) => void;
}

/**
 * Where a segment is made away from the members screen: its filters, the members they match, and
 * its name.
 */
export function SegmentBuilderDialog({
  open,
  onOpenChange,
  returnFocusRef,
  suggestions,
  onCreated,
}: SegmentBuilderDialogProps) {
  const builder = useSegmentBuilder({ onCreated, onDone: () => onOpenChange(false) });
  const { draft, hasError, save } = builder;
  // A click outside or Escape would throw the segment away. Cancel is the one way to do that.
  const keepOpen = builder.isDirty || draft.isPending;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        aria-describedby={undefined}
        className="flex h-[min(84vh,640px)] max-h-[calc(100vh-16vmin)] max-w-[832px] flex-col"
        data-testid="segment-builder-dialog"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocusRef.current?.focus();
        }}
        onEscapeKeyDown={(event) => {
          if (keepOpen) {
            event.preventDefault();
          }
        }}
        onInteractOutside={(event) => {
          if (keepOpen) {
            event.preventDefault();
          }
        }}
        onOpenAutoFocus={(event) => {
          // The dialog itself, rather than the first suggestion.
          event.preventDefault();
          (event.currentTarget as HTMLElement).focus();
        }}
        // The filter menu opens outside the dialog, whose scroll lock would block its scrolling.
        onTouchMove={(event) => event.stopPropagation()}
        onWheel={(event) => event.stopPropagation()}
      >
        <DialogHeader>
          <DialogTitle>Create new segment</DialogTitle>
        </DialogHeader>
        {/* Side by side, each column scrolls on its own. Narrower, they stack and scroll as one. */}
        <div className="flex min-h-0 grow flex-col gap-6 overflow-y-auto border-b border-border md:grid md:grid-cols-[minmax(0,1fr)_340px] md:grid-rows-[minmax(0,1fr)] md:gap-0 md:overflow-visible">
          {/* Padded so scrolling doesn't clip a focused control's ring. */}
          <div className="-ml-1 shrink-0 pt-1 pb-6 pl-1 md:overflow-y-auto md:pr-10">
            <SegmentBuilderForm builder={builder} suggestions={suggestions} />
          </div>
          <div className="flex min-h-0 shrink-0 grow flex-col border-border pt-1 md:border-l md:pl-10">
            <MembersPreview filter={builder.conditions.filter} />
          </div>
        </div>
        <DialogFooter>
          <Button disabled={draft.isPending} variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            disabled={draft.isPending}
            variant={hasError ? 'destructive' : 'default'}
            onClick={() => void save()}
          >
            {draft.isPending ? 'Creating…' : hasError ? 'Retry' : 'Create'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
