import { useMembersCount } from '@tryghost/admin-x-framework/api/members';
import type { Segment } from '@tryghost/admin-x-framework/api/segments';
import {
  Command,
  CommandCheck,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@tryghost/shade/components';
import { Text } from '@tryghost/shade/primitives';
import { LucideIcon, formatNumber } from '@tryghost/shade/utils';

/** How many members a segment has. Nothing while it isn't known. */
function MemberCount({ filter }: { filter: string }) {
  const { count } = useMembersCount(filter);
  return count === null ? null : (
    <span className="font-mono text-muted-foreground tabular-nums">{formatNumber(count)}</span>
  );
}

interface SegmentListProps {
  segments: Segment[];
  isLoading: boolean;
  /** Loads the segments again, offered when they failed to load. */
  onRetry?: () => void;
  selectedId?: string;
  onSelect: (segment: Segment) => void;
  onNewSegment: () => void;
}

/** A search, each segment with its member count, and a last row that starts a new one. */
export function SegmentList({
  segments,
  isLoading,
  onRetry,
  selectedId,
  onSelect,
  onNewSegment,
}: SegmentListProps) {
  return (
    <Command>
      <CommandInput aria-label="Search segments" placeholder="Search segments..." />
      <CommandList>
        {segments.length > 0 && (
          <CommandGroup className="p-0">
            {segments.map((segment) => (
              <CommandItem key={segment.id} value={segment.name} onSelect={() => onSelect(segment)}>
                <span className="min-w-0 truncate">{segment.name}</span>
                <MemberCount filter={segment.filter} />
                {segment.id === selectedId && <CommandCheck />}
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {isLoading && (
          <Text as="p" className="p-2" size="sm" tone="secondary">
            Loading segments...
          </Text>
        )}
        <CommandGroup className="p-0" forceMount>
          {onRetry && (
            <CommandItem value="__retry-segments__" forceMount onSelect={onRetry}>
              Retry loading segments
            </CommandItem>
          )}
          <CommandItem
            className="font-semibold text-green"
            value="__new-segment__"
            forceMount
            onSelect={onNewSegment}
          >
            <LucideIcon.Plus className="size-4" />
            <span>New segment</span>
          </CommandItem>
        </CommandGroup>
      </CommandList>
    </Command>
  );
}
