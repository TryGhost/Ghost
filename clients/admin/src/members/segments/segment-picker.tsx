import { useBrowseSegments } from '@tryghost/admin-x-framework/api/segments';
import {
  Combobox,
  ComboboxContent,
  ComboboxTrigger,
  ComboboxValue,
} from '@tryghost/shade/components';
import { LucideIcon } from '@tryghost/shade/utils';
import { useState } from 'react';
import { SegmentList } from './segment-list';

interface SegmentPickerProps {
  id?: string;
  /** The id of the segment chosen, if one is. */
  value?: string;
  onChange: (segmentId: string) => void;
  disabled?: boolean;
  /** Classes for the list, such as those a canvas needs. */
  contentClassName?: string;
  'aria-describedby'?: string;
  'aria-invalid'?: true;
  'aria-labelledby'?: string;
}

/** A form field for choosing a segment. */
export function SegmentPicker({
  value,
  onChange,
  disabled = false,
  contentClassName,
  ...triggerProps
}: SegmentPickerProps) {
  const { data, isLoading, isError, refetch } = useBrowseSegments({ defaultErrorHandler: false });
  const [open, setOpen] = useState(false);
  const segments = data?.segments ?? [];

  let displayName = 'Select a segment...';
  if (value) {
    displayName =
      segments.find((segment) => segment.id === value)?.name ??
      (isLoading ? 'Loading segment...' : 'Segment unavailable');
  }

  return (
    <Combobox open={!disabled && open} modal onOpenChange={setOpen}>
      <ComboboxTrigger
        {...triggerProps}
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
          onRetry={isError ? () => void refetch() : undefined}
          onSelect={(segment) => {
            onChange(segment.id);
            setOpen(false);
          }}
        />
      </ComboboxContent>
    </Combobox>
  );
}
