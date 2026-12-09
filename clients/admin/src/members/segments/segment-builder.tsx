import MembersFilters from '@/members/components/members-filters';
import { MEMBER_VIEW_NAME_MAX_LENGTH } from '@/members/hooks/use-member-views';
import type { Segment } from '@tryghost/admin-x-framework/api/segments';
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
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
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
import { Inline, Stack, Text } from '@tryghost/shade/primitives';
import { LucideIcon, cn, formatNumber } from '@tryghost/shade/utils';
import { type RefObject, useId, useMemo, useState } from 'react';
import type { MemberColumnCustomField } from '@/members/member-query-params';
import { getPreviewColumns } from './preview-columns';
import { formatMemberName, memberAvatarProps } from '@/members/member-format';
import { type SegmentSuggestion, useNewSuggestions } from './segment-suggestions';
import { SuggestionChips } from './suggestion-chips';
import { useMatchingMembers } from './prototype/fake-results';
import { type SegmentBuilder, useSegmentBuilder } from './use-segment-builder';

type PreviewMember = ReturnType<typeof useMatchingMembers>['members'][number];

/** A member's avatar and name, with their email on hover so the row stays one line. */
function PreviewMemberName({ member }: { member: PreviewMember }) {
  const name = (
    <Inline className="min-w-0" gap="md">
      <Avatar className="size-8 min-w-8" {...memberAvatarProps(member)} src={member.avatar_image} />
      <span className="truncate">{formatMemberName(member)}</span>
    </Inline>
  );

  // Without a name, the row already shows the email.
  if (!member.name || !member.email) {
    return name;
  }

  return (
    <HoverCard closeDelay={100} openDelay={300}>
      <HoverCardTrigger asChild>
        <span className="flex max-w-max min-w-0 cursor-default">{name}</span>
      </HoverCardTrigger>
      <HoverCardContent align="start" className="w-auto max-w-80 p-3" side="top">
        <Inline gap="md">
          <Avatar
            className="size-10 min-w-10"
            {...memberAvatarProps(member)}
            src={member.avatar_image}
          />
          <Stack className="min-w-0" gap="none">
            <Text as="span" className="truncate" size="sm" weight="semibold">
              {member.name}
            </Text>
            <Text as="span" className="truncate" size="sm" tone="secondary">
              {member.email}
            </Text>
          </Stack>
        </Inline>
      </HoverCardContent>
    </HoverCard>
  );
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
  const isEmpty = !isLoading && !isError && members.length === 0;

  return (
    <div
      className="flex h-60 flex-col overflow-x-hidden overflow-y-auto border-b border-border"
      data-testid="segment-builder-preview"
    >
      <Table className="table-fixed">
        {/* Without members to label, it would only compete with the message below. */}
        {!isEmpty && !isError && (
          <TableHeader className="sticky top-0 z-10 bg-surface-elevated-2">
            <TableRow className="border-b-0" interactive={false}>
              <TableHead className="h-auto p-0 pb-2" scope="col">
                <Inline gap="sm">
                  <span className="text-md leading-[1.35] font-medium tracking-section-heading text-foreground normal-case">
                    Matching members
                  </span>
                  {filter && !isLoading && (
                    <span className="font-mono text-[length:var(--text-control)] font-normal tracking-normal text-muted-foreground tabular-nums">
                      {formatNumber(total)}
                    </span>
                  )}
                </Inline>
              </TableHead>
              {columns.map((column, index) => (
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
        )}
        <TableBody>
          {isLoading &&
            Array.from({ length: 8 }, (_, row) => (
              <TableRow key={row} className="border-b-0" interactive={false}>
                <TableCell className="py-2 pl-0">
                  <Inline gap="md">
                    <Skeleton className="size-8 shrink-0 rounded-full" />
                    <Skeleton className="h-3 w-32 max-w-full" />
                  </Inline>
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
                <PreviewMemberName member={member} />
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
      {isEmpty && (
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

interface SegmentBuilderBodyProps {
  builder: SegmentBuilder;
  suggestions?: SegmentSuggestion[];
  onCancel: () => void;
}

/** The builder's title, form and actions, inside a dialog. */
export function SegmentBuilderBody({ builder, suggestions, onCancel }: SegmentBuilderBodyProps) {
  const { draft, hasError, save } = builder;
  return (
    <>
      <DialogHeader>
        <DialogTitle>Create segment</DialogTitle>
      </DialogHeader>
      {/* Padded so scrolling doesn't clip a focused control's ring. */}
      <div className="-mx-6 -mt-3 -mb-1 flex min-h-0 flex-col overflow-y-auto px-6 py-1">
        <SegmentBuilderForm builder={builder} suggestions={suggestions} />
      </div>
      <DialogFooter>
        <Button disabled={draft.isPending} variant="outline" onClick={onCancel}>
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
    </>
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
  const { draft } = builder;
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
        <SegmentBuilderBody
          builder={builder}
          suggestions={suggestions}
          onCancel={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  );
}
