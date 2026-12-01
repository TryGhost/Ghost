import { useMembersCount } from '@tryghost/admin-x-framework/api/members';
import type { Segment } from '@tryghost/admin-x-framework/api/segments';
import {
  Command,
  CommandCheck,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from '@tryghost/shade/components';
import { Text } from '@tryghost/shade/primitives';
import { LucideIcon, formatNumber } from '@tryghost/shade/utils';

/** How many members a segment has. Nothing while it isn't known. */
function MemberCount({ filter }: { filter: string }) {
  const { count } = useMembersCount(filter);
  return count === null ? null : (
    <span className="font-mono text-xs text-muted-foreground">{formatNumber(count)}</span>
  );
}

// As many as the list shows without scrolling.
const MAX_WITHOUT_SEARCH = 7;

interface SegmentListProps {
  segments: Segment[];
  isLoading: boolean;
  /** Loads the segments again, offered when they failed to load. */
  onRetry?: () => void;
  selectedId?: string;
  onSelect: (segment: Segment) => void;
  onNewSegment: () => void;
}

/**
 * Each segment with its member count, and a last row that starts a new one. A search, once there
 * are too many to see at once.
 */
export function SegmentList({
  segments,
  isLoading,
  onRetry,
  selectedId,
  onSelect,
  onNewSegment,
}: SegmentListProps) {
  const isEmpty = segments.length === 0 && !isLoading && !onRetry;
  const hasSearch = segments.length > MAX_WITHOUT_SEARCH;

  return (
    // Without the search to focus, the list itself takes the keys.
    <Command className="outline-hidden" tabIndex={hasSearch ? -1 : 0}>
      {hasSearch && <CommandInput aria-label="Search segments" placeholder="Search segments..." />}
      <CommandList>
        {segments.length > 0 && (
          <CommandGroup className="p-0">
            {segments.map((segment) => (
              <CommandItem key={segment.id} value={segment.name} onSelect={() => onSelect(segment)}>
                <span className="min-w-0 grow truncate">{segment.name}</span>
                {segment.id === selectedId && <CommandCheck />}
                <MemberCount filter={segment.filter} />
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {isLoading && (
          <Text as="p" className="p-2" size="sm" tone="secondary">
            Loading segments...
          </Text>
        )}
        {isEmpty && (
          <p className="px-2 py-1.5 text-(length:--text-control) text-muted-foreground">
            No segments yet
          </p>
        )}
        {(isEmpty || segments.length > 0) && <CommandSeparator className="-mx-1 my-1" />}
        <CommandGroup className="p-0" forceMount>
          {onRetry && (
            <CommandItem value="__retry-segments__" forceMount onSelect={onRetry}>
              Retry loading segments
            </CommandItem>
          )}
          <CommandItem value="__new-segment__" forceMount onSelect={onNewSegment}>
            <LucideIcon.Plus className="size-4 shrink-0" />
            New segment
          </CommandItem>
        </CommandGroup>
      </CommandList>
    </Command>
  );
}
