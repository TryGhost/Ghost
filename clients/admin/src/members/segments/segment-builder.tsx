import MembersFilters from '@/members/components/members-filters';
import { MEMBER_VIEW_NAME_MAX_LENGTH } from '@/members/hooks/use-member-views';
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
  FieldLabel,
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
import type { MemberColumnCustomField } from '@/members/member-query-params';
import { getPreviewColumns } from './preview-columns';
import { formatMemberName } from '@/members/member-format';
import { type SegmentSuggestion, useNewSuggestions } from './segment-suggestions';
import { SuggestionChips } from './suggestion-chips';
import { useMatchingMembers } from './prototype/fake-results';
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

interface MembersPreviewProps {
  filter?: string;
  filters: Filter[];
  customFields?: MemberColumnCustomField[];
  timezone: string;
}

/** The count of members the filter matches, and the newest of them, by what it filters on. */
function MembersPreview({ filter, filters, customFields, timezone }: MembersPreviewProps) {
  const { members, total, isLoading, isError, retry } = useMatchingMembers(filter, { filters });
  const columns = useMemo(
    () => (filter ? getPreviewColumns(filters, { customFields }) : []),
    [customFields, filter, filters],
  );

  return (
    <div
      className="flex h-60 flex-col overflow-x-hidden overflow-y-auto border-b border-border"
      data-testid="segment-builder-preview"
    >
      <Table className="table-fixed">
        <TableHeader className="sticky top-0 z-10 bg-surface-elevated-2">
          <TableRow className="border-b-0" interactive={false}>
            <TableHead className="h-auto p-0 pb-2" scope="col">
              <Inline gap="sm">
                <span className="text-md leading-[1.35] font-medium tracking-section-heading text-foreground normal-case">
                  Matching members
                </span>
                {filter && !isLoading && !isError && (
                  <span className="font-mono text-[length:var(--text-control)] font-normal tracking-normal text-muted-foreground tabular-nums">
                    {formatNumber(total)}
                  </span>
                )}
              </Inline>
            </TableHead>
            {!isError &&
              columns.map((column, index) => (
                <TableHead
                  key={column.key}
                  className={cn('h-auto w-32 truncate p-0 pb-2 pl-3', index > 0 && 'max-sm:hidden')}
                  scope="col"
                  title={column.label}
                >
                  {column.label}
                </TableHead>
              ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {isLoading &&
            Array.from({ length: 8 }, (_, row) => (
              <TableRow key={row} className="border-b-0" interactive={false}>
                <TableCell className="py-2 pl-0">
                  <Skeleton className="h-3 w-40 max-w-full" />
                </TableCell>
                {columns.map((column, index) => (
                  <TableCell
                    key={column.key}
                    className={cn('py-2 pr-0 pl-3', index > 0 && 'max-sm:hidden')}
                  >
                    <Skeleton className="h-3 w-16" />
                  </TableCell>
                ))}
              </TableRow>
            ))}
          {members.map((member) => (
            <TableRow key={member.id} className="border-b-0" interactive={false}>
              <TableCell className="py-2 pl-0">
                <span className="block truncate">{formatMemberName(member)}</span>
              </TableCell>
              {columns.map((column, index) => {
                const value = column.getValue(member, timezone);
                return (
                  <TableCell
                    key={column.key}
                    className={cn('py-2 pr-0 pl-3', index > 0 && 'max-sm:hidden')}
                  >
                    {value === null ? (
                      <span className="text-muted-foreground">{column.emptyText ?? '-'}</span>
                    ) : (
                      <span
                        className={cn(
                          'block truncate',
                          column.isFigure && 'font-mono tabular-nums',
                        )}
                        title={value}
                      >
                        {value}
                      </span>
                    )}
                  </TableCell>
                );
              })}
            </TableRow>
          ))}
          {total > members.length && (
            <TableRow className="border-b-0" interactive={false}>
              <TableCell className="px-0" colSpan={columns.length + 1}>
                <Text as="span" size="sm" tone="secondary">
                  and {formatNumber(total - members.length)} more
                </Text>
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
      {isError && (
        <EmptyIndicator
          actions={
            <Button size="sm" type="button" variant="outline" onClick={retry}>
              Retry
            </Button>
          }
          className="grow"
          description="You can still create the segment without a preview."
          title="Couldn’t load results"
        >
          <LucideIcon.Users />
        </EmptyIndicator>
      )}
      {!isLoading && !isError && members.length === 0 && (
        <EmptyIndicator
          className="grow"
          description={filter ? 'Try a different filter' : undefined}
          title={filter ? 'No members match' : 'Add filters to see matches'}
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
  // Shown once a filter is complete, until they are all cleared.
  const [showMembers, setShowMembers] = useState(false);
  if (conditions.filter && !showMembers) {
    setShowMembers(true);
  } else if (!hasFilters && showMembers) {
    setShowMembers(false);
  }
  // What the members are of while they close.
  const [last, setLast] = useState<{ filter: string; filters: Filter[] }>();
  if (conditions.filter && conditions.filter !== last?.filter) {
    setLast({ filter: conditions.filter, filters: conditions.completeFilters });
  }

  return (
    <FieldGroup className="shrink-0 gap-8">
      <Field data-invalid={Boolean(draft.error) || undefined}>
        <FieldLabel className="text-md! leading-[1.35]! tracking-section-heading" htmlFor={nameId}>
          Name
        </FieldLabel>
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
        className="gap-3"
        data-invalid={Boolean(filterError) || undefined}
      >
        <FieldLabel className="text-md! leading-[1.35]! tracking-section-heading" id={filtersId}>
          Conditions
        </FieldLabel>
        <FilterBar className="mt-0">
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
          >
            <FilterBar.Action type="button" variant="ghost" onClick={() => builder.setFilters([])}>
              Clear
            </FilterBar.Action>
          </MembersFilters>
        </FilterBar>
        {filterError && <FieldError>{filterError}</FieldError>}
        {suggestions.length > 0 && (
          // Closed, it gives back the gap the field puts above it.
          <div
            ref={(element) => {
              if (element) {
                element.inert = hasFilters;
              }
            }}
            aria-hidden={hasFilters}
            className={cn(
              'grid transition-[grid-template-rows,margin,opacity] duration-200 ease-out motion-reduce:transition-none',
              hasFilters ? '-mt-3 grid-rows-[0fr] opacity-0' : 'grid-rows-[1fr]',
            )}
          >
            {/* Padded so it doesn't clip a focused chip's ring. */}
            <div className="-m-1 min-w-0 overflow-hidden p-1">
              <SuggestionChips suggestions={suggestions} onPick={builder.pick} />
            </div>
          </div>
        )}
      </Field>
      {/* Closed, it gives back the gap the group puts above it. */}
      <div
        aria-hidden={!showMembers}
        className={cn(
          'grid transition-[grid-template-rows,margin,opacity] duration-200 ease-out motion-reduce:transition-none',
          showMembers ? 'grid-rows-[1fr]' : '-mt-8 grid-rows-[0fr] opacity-0',
        )}
        onTransitionEnd={(event) => {
          if (event.target === event.currentTarget && !showMembers) {
            setLast(undefined);
          }
        }}
      >
        <div className="min-h-0 overflow-hidden">
          {(showMembers || last) && (
            <MembersPreview
              customFields={conditions.customFields}
              filter={showMembers ? conditions.filter : last?.filter}
              filters={(showMembers ? conditions.completeFilters : last?.filters) ?? []}
              timezone={conditions.timezone}
            />
          )}
        </div>
      </div>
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
        className="flex max-h-[calc(100vh-16vmin)] max-w-[600px] flex-col"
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
          <DialogTitle>Create segment</DialogTitle>
        </DialogHeader>
        {/* Padded so scrolling doesn't clip a focused control's ring. */}
        <div className="-mx-6 -mt-3 -mb-1 flex min-h-0 flex-col overflow-y-auto px-6 py-1">
          <SegmentBuilderForm builder={builder} suggestions={suggestions} />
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
