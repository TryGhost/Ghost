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
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
  Input,
  List,
  ListItem,
  ListItemContent,
  Popover,
  PopoverAnchor,
  PopoverContent,
  Skeleton,
} from '@tryghost/shade/components';
import { type Filter, FilterBar } from '@tryghost/shade/patterns';
import { Inline, Stack, Text } from '@tryghost/shade/primitives';
import { LucideIcon, cn, formatNumber } from '@tryghost/shade/utils';
import { type RefObject, useId, useMemo, useState } from 'react';
import { formatMemberName, memberAvatarProps } from '@/members/member-format';
import { type SegmentSuggestion, useNewSuggestions } from '@/members/segments/segment-suggestions';
import { SuggestionChips } from './suggestion-chips';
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

// The rest are counted.
const PREVIEW_SIZE = 25;

const STATUS_LABELS: Record<Member['status'], string> = {
  free: 'Free',
  paid: 'Paid',
  comped: 'Complimentary',
  gift: 'Gift',
};

function PreviewMessage({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <Stack align="center" className="py-8 text-center" gap="sm" justify="center">
      {icon}
      <Text size="sm" tone="secondary">
        {children}
      </Text>
    </Stack>
  );
}

/** The count of members the filter matches, and the first of them. */
function MatchingMembersPreview({ filter }: { filter: string }) {
  const { data, isLoading } = useBrowseMembers({
    searchParams: { filter, limit: String(PREVIEW_SIZE), order: 'created_at desc' },
    placeholderData: keepPreviousData,
    defaultErrorHandler: false,
  });
  const members = data?.members ?? [];
  const total = data?.meta?.pagination.total ?? members.length;

  return (
    <Stack gap="sm">
      <Text size="sm" tone="secondary">
        {isLoading ? (
          'Matching members'
        ) : (
          <>
            <Text as="span" size="sm" weight="semibold">
              {formatNumber(total)}
            </Text>{' '}
            {total === 1 ? 'member matches' : 'members match'}
          </>
        )}
      </Text>
      <div
        className="max-h-44 overflow-y-auto rounded-md border border-border"
        data-testid="segment-builder-preview"
      >
        {isLoading ? (
          <Stack className="px-4 py-3" gap="md">
            {Array.from({ length: 4 }, (_, index) => (
              <Inline key={index} gap="md">
                <Skeleton className="size-8 rounded-full" />
                <Skeleton className="h-3 w-40" />
              </Inline>
            ))}
          </Stack>
        ) : members.length === 0 ? (
          <PreviewMessage icon={<LucideIcon.Users className="size-5 text-muted-foreground" />}>
            No members match these filters.
          </PreviewMessage>
        ) : (
          // A row's highlight layer reaches 16px past it, so without the gutter the box scrolls
          // sideways.
          <List className="px-4">
            {members.map((member) => (
              <ListItem key={member.id} hover={false}>
                <ListItemContent className="flex items-center gap-3 py-2">
                  <Avatar
                    className="size-8 min-w-8"
                    {...memberAvatarProps(member)}
                    src={member.avatar_image}
                  />
                  <Stack className="min-w-0 grow" gap="none">
                    <Text as="span" className="truncate" size="sm" weight="medium">
                      {formatMemberName(member)}
                    </Text>
                    {member.name && member.email && (
                      <Text as="span" className="truncate" size="sm" tone="secondary">
                        {member.email}
                      </Text>
                    )}
                  </Stack>
                  <Text as="span" className="shrink-0" size="sm" tone="secondary">
                    {STATUS_LABELS[member.status]}
                  </Text>
                </ListItemContent>
              </ListItem>
            ))}
            {total > members.length && (
              <ListItem hover={false}>
                <ListItemContent className="py-2">
                  <Text as="span" size="sm" tone="secondary">
                    and {formatNumber(total - members.length)} more
                  </Text>
                </ListItemContent>
              </ListItem>
            )}
          </List>
        )}
      </div>
    </Stack>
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
    hasFilters: conditions.filters.length > 0,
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
  const { conditions, draft, filterError, hasFilters, save } = builder;
  // The name is asked for once there is a filter, or once a save finds it missing.
  const showName = Boolean(conditions.filter) || Boolean(draft.error);

  return (
    <FieldGroup className="gap-5">
      {suggestions.length > 0 && !hasFilters && (
        <SuggestionChips suggestions={suggestions} onPick={builder.pick} />
      )}
      <Field data-invalid={Boolean(filterError) || undefined}>
        <FilterBar
          className={cn('mt-0 transition-[padding] duration-200 ease-out', !hasFilters && 'p-1!')}
        >
          <MembersFilters
            filters={conditions.filters}
            multipleActiveSubscriptionsCount={0}
            embedded
            onFiltersChange={builder.setFilters}
          />
        </FilterBar>
        {filterError && <FieldError>{filterError}</FieldError>}
      </Field>
      {/* Each row opens downwards. Closed, it gives back the gap the group puts above it. */}
      <div
        className={cn(
          'grid transition-[grid-template-rows,margin] duration-200 ease-out',
          conditions.filter ? 'grid-rows-[1fr]' : '-mt-5 grid-rows-[0fr]',
        )}
      >
        <div className="overflow-hidden">
          {conditions.filter && <MatchingMembersPreview filter={conditions.filter} />}
        </div>
      </div>
      <div
        className={cn(
          'grid transition-[grid-template-rows,margin] duration-200 ease-out',
          showName ? 'grid-rows-[1fr]' : '-mt-5 grid-rows-[0fr]',
        )}
      >
        <div className="-m-1 overflow-hidden p-1">
          {/* Padded so the closing row doesn't clip the field's focus ring. */}
          {showName && (
            <Field data-invalid={Boolean(draft.error) || undefined}>
              <FieldLabel htmlFor={nameId}>Name</FieldLabel>
              <Input
                aria-invalid={Boolean(draft.error) || undefined}
                autoComplete="off"
                id={nameId}
                maxLength={MEMBER_VIEW_NAME_MAX_LENGTH}
                placeholder="Enter segment name"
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
          )}
        </div>
      </div>
    </FieldGroup>
  );
}

interface SegmentBuilderActionsProps {
  builder: SegmentBuilder;
  onCancel: () => void;
}

function SegmentBuilderActions({ builder, onCancel }: SegmentBuilderActionsProps) {
  const { draft, hasError, save } = builder;

  return (
    <Inline gap="sm" justify="end">
      <Button disabled={draft.isPending} size="sm" variant="outline" onClick={onCancel}>
        Cancel
      </Button>
      <Button
        disabled={draft.isPending}
        size="sm"
        variant={hasError ? 'destructive' : 'default'}
        onClick={() => void save()}
      >
        {draft.isPending ? 'Saving…' : hasError ? 'Retry' : 'Save'}
      </Button>
    </Inline>
  );
}

interface SegmentBuilderPopoverProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** What the popover hangs from, and what has focus once it closes. */
  anchorRef: RefObject<HTMLElement>;
  className?: string;
  /** Segments to start from, offered while there is no filter. */
  suggestions?: SegmentSuggestion[];
  onCreated?: (segment: Segment) => void;
}

function SegmentBuilderPopoverContent({
  anchorRef,
  className,
  onOpenChange,
  suggestions,
  onCreated,
}: Omit<SegmentBuilderPopoverProps, 'open'>) {
  const builder = useSegmentBuilder({ onCreated, onDone: () => onOpenChange(false) });
  // A click outside or Escape would throw the segment away. Cancel is the one way to do that.
  const keepOpen = builder.isDirty || builder.draft.isPending;

  return (
    <PopoverContent
      aria-label="New segment"
      className={cn(
        'max-h-(--radix-popover-content-available-height) max-w-[calc(100vw-32px)] overflow-y-auto transition-[width] duration-200 ease-out',
        builder.hasFilters ? 'w-[600px]' : 'w-[360px]',
        className,
      )}
      collisionPadding={16}
      data-testid="segment-builder-popover"
      sideOffset={8}
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        anchorRef.current?.focus();
      }}
      onEscapeKeyDown={(event) => {
        if (keepOpen) {
          event.preventDefault();
        }
      }}
      // Opened as a picker closes, which hands focus back to its own button.
      onFocusOutside={(event) => event.preventDefault()}
      onPointerDownOutside={(event) => {
        if (keepOpen) {
          event.preventDefault();
        }
      }}
    >
      <Stack gap="lg">
        <SegmentBuilderForm builder={builder} suggestions={suggestions} />
        <SegmentBuilderActions builder={builder} onCancel={() => onOpenChange(false)} />
      </Stack>
    </PopoverContent>
  );
}

/**
 * Where a segment is made away from the members screen: its filters, the members they match, and
 * its name.
 */
export function SegmentBuilderPopover({ open, anchorRef, ...props }: SegmentBuilderPopoverProps) {
  return (
    // Modal, so it can't be scrolled away from the control it belongs to.
    <Popover open={open} modal onOpenChange={props.onOpenChange}>
      <PopoverAnchor virtualRef={anchorRef} />
      {open && <SegmentBuilderPopoverContent anchorRef={anchorRef} {...props} />}
    </Popover>
  );
}
