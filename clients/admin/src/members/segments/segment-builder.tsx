import MembersFilters from '@/members/components/members-filters';
import { MEMBER_VIEW_NAME_MAX_LENGTH } from '@/members/hooks/use-member-views';
import { buildMemberFields } from '@/members/member-filter-catalog';
import {
  isPredicateEnabled,
  parseMemberFilter,
  serializeMemberFilters,
} from '@/members/member-filter-query';
import { useCustomFieldDefinitionsIncludingArchived } from '@/shared/member-custom-fields/use-definitions';
import { type Member, useBrowseMembers } from '@tryghost/admin-x-framework/api/members';
import { useBrowseNewsletters } from '@tryghost/admin-x-framework/api/newsletters';
import type { Segment } from '@tryghost/admin-x-framework/api/segments';
import { useBrowseSettings } from '@tryghost/admin-x-framework/api/settings';
import { getSiteTimezone } from '@tryghost/admin-x-framework/utils/get-site-timezone';
import { keepPreviousData } from '@tanstack/react-query';
import {
  Avatar,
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
import { formatMemberName, memberAvatarProps } from '@/members/member-format';
import { type SegmentSuggestion, useNewSuggestions } from './segment-suggestions';
import { SuggestionChips } from './suggestion-chips';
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

// The rest are counted.
const PREVIEW_SIZE = 25;

const STATUS_LABELS: Record<Member['status'], string> = {
  free: 'Free',
  paid: 'Paid',
  comped: 'Complimentary',
  gift: 'Gift',
};

/** The count of members the filter matches, and the newest of them. Without one, of all members. */
function MembersPreview({ filter }: { filter?: string }) {
  const { data, isLoading } = useBrowseMembers({
    searchParams: {
      ...(filter ? { filter } : {}),
      limit: String(PREVIEW_SIZE),
      order: 'created_at desc',
    },
    placeholderData: keepPreviousData,
    defaultErrorHandler: false,
  });
  const members = data?.members ?? [];
  const total = data?.meta?.pagination.total ?? members.length;

  return (
    <div
      className="flex min-h-40 grow basis-0 flex-col overflow-x-hidden overflow-y-auto border-b border-border"
      data-testid="segment-builder-preview"
    >
      <Table className="table-fixed">
        <TableHeader className="sticky top-0 z-10 bg-surface-elevated-2">
          <TableRow className="border-b-0" interactive={false}>
            <TableHead className="pl-0" scope="col">
              <Inline gap="sm">
                <FieldLabel
                  className="text-md! font-semibold tracking-normal text-foreground normal-case"
                  asChild
                >
                  <span>{filter ? 'Matching members' : 'Members'}</span>
                </FieldLabel>
                {!isLoading && (
                  <span className="font-mono text-[length:var(--text-control)] font-normal tracking-normal text-muted-foreground tabular-nums">
                    {formatNumber(total)}
                  </span>
                )}
              </Inline>
            </TableHead>
            <TableHead className="w-28 pr-0" scope="col">
              <span className="sr-only">Status</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {isLoading &&
            Array.from({ length: 4 }, (_, index) => (
              <TableRow key={index} className="border-b-0" interactive={false}>
                <TableCell className="py-1.5 pl-0">
                  <Inline gap="sm">
                    <Skeleton className="size-8 rounded-full" />
                    <Skeleton className="h-3 w-40" />
                  </Inline>
                </TableCell>
                <TableCell className="py-1.5 pr-0">
                  <Skeleton className="ml-auto h-3 w-12" />
                </TableCell>
              </TableRow>
            ))}
          {members.map((member) => (
            <TableRow key={member.id} className="border-b-0" interactive={false}>
              <TableCell className="py-1.5 pl-0">
                <Inline gap="sm">
                  <Avatar
                    className="size-8 min-w-8"
                    {...memberAvatarProps(member)}
                    src={member.avatar_image}
                  />
                  <span className="min-w-0 truncate font-medium">{formatMemberName(member)}</span>
                </Inline>
              </TableCell>
              <TableCell className="py-1.5 pr-0 text-right">
                {STATUS_LABELS[member.status]}
              </TableCell>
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
          title={filter ? 'No members match these filters' : 'No members yet'}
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
    <FieldGroup className="shrink-0 grow gap-6">
      <Field data-invalid={Boolean(draft.error) || undefined}>
        <FieldLabel className="text-md! font-semibold" htmlFor={nameId}>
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
      <Field aria-labelledby={filtersId} data-invalid={Boolean(filterError) || undefined}>
        <FieldLabel className="text-md! font-semibold" id={filtersId}>
          Who to include
        </FieldLabel>
        <div>
          <Inline
            className={cn(
              'relative',
              // Padded so the scrolling row doesn't clip a focused button's ring.
              !hasFilters &&
                '-m-1 [scrollbar-width:none] overflow-x-auto p-1 [&::-webkit-scrollbar]:hidden',
            )}
            gap={hasFilters ? 'none' : 'sm'}
          >
            {suggestions.length > 0 && (
              <div
                ref={(element) => {
                  if (element) {
                    element.inert = hasFilters;
                  }
                }}
                aria-hidden={hasFilters}
                className={cn(
                  'shrink-0 transition-opacity duration-200 ease-out motion-reduce:transition-none',
                  hasFilters &&
                    'pointer-events-none absolute inset-y-0 left-0 max-w-full overflow-hidden opacity-0',
                )}
              >
                <SuggestionChips suggestions={suggestions} onPick={builder.pick} />
              </div>
            )}
            {/* One bar throughout, so the filters keep their place as the first is added. */}
            <FilterBar
              className={cn(
                'mt-0 transition-[padding,background-color] duration-200 ease-out motion-reduce:transition-none',
                !hasFilters && 'w-auto shrink-0 bg-transparent p-0',
              )}
            >
              <MembersFilters
                addFilterLabel={suggestions.length > 0 ? 'More filters' : 'Add filter'}
                filters={conditions.filters}
                multipleActiveSubscriptionsCount={0}
                clearable
                embedded
                onFiltersChange={builder.setFilters}
              />
            </FilterBar>
          </Inline>
        </div>
        {filterError && <FieldError>{filterError}</FieldError>}
      </Field>
      <MembersPreview filter={conditions.filter} />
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
        className="flex h-[84vh] max-h-[calc(100vh-16vmin)] flex-col"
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
        {/* Padded so scrolling doesn't clip a focused control's ring. */}
        <div className="-mx-6 -my-1 flex min-h-0 grow flex-col overflow-y-auto px-6 py-1">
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
