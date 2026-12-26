import type { Segment } from '@tryghost/admin-x-framework/api/segments';
import { useNavigate } from '@tryghost/admin-x-framework';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Popover,
  PopoverAnchor,
} from '@tryghost/shade/components';
import { FilterBar } from '@tryghost/shade/patterns';
import { LucideIcon } from '@tryghost/shade/utils';
import { useRef, useState } from 'react';
import { useFilterActionsPlacement } from '@/members/components/filter-actions-placement';
import { SaveSegmentForm } from './save-segment-popover';
import { useCreateSegment } from './use-create-segment';
import { segmentPath } from './segment-path';
import { UpdateSegmentDialog } from './update-segment-dialog';

export function ResetSegmentButton({ segment }: { segment: Segment }) {
  const placement = useFilterActionsPlacement();
  const navigate = useNavigate();

  if (placement === 'sheet') {
    return null;
  }

  return (
    <FilterBar.Action
      className="items-center"
      type="button"
      variant="ghost"
      onClick={() => navigate(segmentPath(segment.slug))}
    >
      Reset
    </FilterBar.Action>
  );
}

interface SaveSegmentChangesProps {
  filter: string;
  segment: Segment;
}

export function SaveSegmentChanges({ filter, segment }: SaveSegmentChangesProps) {
  const navigate = useNavigate();
  const [saving, setSaving] = useState(false);
  const [updating, setUpdating] = useState(false);
  const openingSaveForm = useRef(false);
  const openSegment = (opened: Segment) => navigate(segmentPath(opened.slug));
  const { create, isPending } = useCreateSegment(openSegment);

  return (
    <>
      <Popover open={saving} onOpenChange={(next) => !isPending && setSaving(next)}>
        <DropdownMenu>
          <PopoverAnchor asChild>
            <DropdownMenuTrigger asChild>
              <FilterBar.Action>Save changes</FilterBar.Action>
            </DropdownMenuTrigger>
          </PopoverAnchor>
          <DropdownMenuContent
            align="end"
            onCloseAutoFocus={(event) => {
              if (openingSaveForm.current) {
                openingSaveForm.current = false;
                event.preventDefault();
              }
            }}
          >
            <DropdownMenuItem onSelect={() => setUpdating(true)}>
              <LucideIcon.RefreshCw className="size-4" />
              Update segment
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => {
                openingSaveForm.current = true;
                setSaving(true);
              }}
            >
              <LucideIcon.Plus className="size-4" />
              Save as new segment
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        {saving && (
          <SaveSegmentForm
            key={filter}
            isPending={isPending}
            onClose={() => setSaving(false)}
            onSave={(name) => create(name, filter)}
          />
        )}
      </Popover>
      {updating && (
        <UpdateSegmentDialog
          nextFilter={filter}
          segment={segment}
          onOpenChange={setUpdating}
          onUpdated={() => openSegment(segment)}
        />
      )}
    </>
  );
}
