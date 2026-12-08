import { useBrowseSegments } from '@tryghost/admin-x-framework/api/segments';
import {
  Combobox,
  ComboboxContent,
  ComboboxTrigger,
  ComboboxValue,
} from '@tryghost/shade/components';
import { LucideIcon } from '@tryghost/shade/utils';
import { useRef, useState } from 'react';
import { SegmentBuilderDialog } from './segment-builder';
import { SegmentList } from '@/members/segments/segment-list';
import type { SegmentSuggestion } from '@/members/segments/segment-suggestions';

interface SegmentPickerProps {
  id?: string;
  /** The id of the segment chosen, if one is. */
  value?: string;
  /** Whether the chosen segment was deleted, which leaves none chosen. */
  deleted?: boolean;
  onChange: (segmentId: string) => void;
  disabled?: boolean;
  /** Segments the builder offers to start from. */
  suggestions?: SegmentSuggestion[];
  /** Classes for the list, such as those a canvas needs. */
  contentClassName?: string;
  'aria-describedby'?: string;
  'aria-invalid'?: true;
  'aria-labelledby'?: string;
}

/** A form field for choosing a segment, or making a new one, which becomes the one chosen. */
export function SegmentPicker({
  value,
  deleted = false,
  onChange,
  disabled = false,
  suggestions,
  contentClassName,
  ...triggerProps
}: SegmentPickerProps) {
  const { data, isLoading, isError, refetch } = useBrowseSegments({ defaultErrorHandler: false });
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  // Each new segment starts from an empty builder.
  const [builderKey, setBuilderKey] = useState(0);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const segments = data?.segments ?? [];

  let displayName = 'Select a segment...';
  if (deleted) {
    displayName = '(segment deleted)';
  } else if (value) {
    displayName =
      segments.find((segment) => segment.id === value)?.name ??
      (isLoading ? 'Loading segment...' : 'Segment unavailable');
  }

  return (
    <>
      <Combobox open={!disabled && open} modal onOpenChange={setOpen}>
        <ComboboxTrigger
          {...triggerProps}
          ref={triggerRef}
          className={disabled ? '[&>svg:last-child]:hidden' : undefined}
          disabled={disabled}
        >
          <ComboboxValue placeholder={!value}>{displayName}</ComboboxValue>
          {disabled && <LucideIcon.Lock aria-hidden="true" className="ml-2 size-4 shrink-0" />}
        </ComboboxTrigger>
        <ComboboxContent className={contentClassName}>
          <SegmentList
            isLoading={isLoading}
            segments={segments}
            selectedId={value}
            onNewSegment={() => {
              setOpen(false);
              setCreating(true);
              setBuilderKey((key) => key + 1);
            }}
            onRetry={isError ? () => void refetch() : undefined}
            onSelect={(segment) => {
              onChange(segment.id);
              setOpen(false);
            }}
          />
        </ComboboxContent>
      </Combobox>
      {builderKey > 0 && (
        <SegmentBuilderDialog
          key={builderKey}
          open={!disabled && creating}
          returnFocusRef={triggerRef}
          suggestions={suggestions}
          onCreated={(segment) => onChange(segment.id)}
          onOpenChange={setCreating}
        />
      )}
    </>
  );
}
