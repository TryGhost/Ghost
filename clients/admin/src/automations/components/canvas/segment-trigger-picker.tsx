import { useId } from 'react';
import { FieldError, Label } from '@tryghost/shade/components';
import { Stack, Text } from '@tryghost/shade/primitives';
import {
  SegmentPicker,
  setFakeDeletedSegment,
  useFakeDeletedSegment,
  useSegmentSuggestions,
} from '@/members/api';

type SegmentTriggerPickerProps = {
  deleted: boolean;
  disabled: boolean;
  errorMessage?: string;
  /** Prototype: a note under the dropdown, for the UI states page. */
  hint?: string;
  segmentId?: string;
  onChange: (segmentId: string) => void;
};

export function SegmentTriggerPicker({
  deleted,
  disabled,
  errorMessage,
  hint,
  segmentId,
  onChange,
}: SegmentTriggerPickerProps) {
  const id = useId();
  const suggestions = useSegmentSuggestions();
  const fakeDeleted = useFakeDeletedSegment();

  return (
    <Stack className="nowheel" gap="sm">
      {/* Not linked with htmlFor, which would carry the label's hover onto the picker. */}
      <Label
        className="leading-normal font-normal"
        id={`${id}-label`}
        onClick={(event) => {
          // Focus the picker without forwarding a click that would open it.
          event.preventDefault();
          document.getElementById(id)?.focus();
        }}
      >
        Triggered when a member enters this segment:
      </Label>
      <SegmentPicker
        aria-describedby={
          [disabled && `${id}-locked`, hint && `${id}-hint`, errorMessage && `${id}-error`]
            .filter(Boolean)
            .join(' ') || undefined
        }
        aria-invalid={Boolean(errorMessage) || undefined}
        aria-labelledby={`${id}-label`}
        contentClassName="nodrag nopan nowheel"
        deleted={deleted || fakeDeleted}
        disabled={disabled}
        id={id}
        suggestions={suggestions}
        value={fakeDeleted ? undefined : segmentId}
        onChange={(nextSegmentId) => {
          setFakeDeletedSegment(false);
          onChange(nextSegmentId);
        }}
      />
      {disabled && (
        <Text as="p" id={`${id}-locked`} size="sm" tone="secondary">
          Turn off automation to edit trigger
        </Text>
      )}
      {hint && (
        <Text as="p" id={`${id}-hint`} size="sm" tone="secondary">
          {hint}
        </Text>
      )}
      {errorMessage && <FieldError id={`${id}-error`}>{errorMessage}</FieldError>}
    </Stack>
  );
}
