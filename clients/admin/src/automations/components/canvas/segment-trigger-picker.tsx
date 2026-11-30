import { useId } from 'react';
import { FieldError, Label } from '@tryghost/shade/components';
import { Stack, Text } from '@tryghost/shade/primitives';
import { SegmentPicker, useSegmentSuggestions } from '@/members/api';

type SegmentTriggerPickerProps = {
  disabled: boolean;
  errorMessage?: string;
  segmentId?: string;
  onChange: (segmentId: string) => void;
};

export function SegmentTriggerPicker({
  disabled,
  errorMessage,
  segmentId,
  onChange,
}: SegmentTriggerPickerProps) {
  const id = useId();
  const suggestions = useSegmentSuggestions();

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
          [disabled && `${id}-locked`, errorMessage && `${id}-error`].filter(Boolean).join(' ') ||
          undefined
        }
        aria-invalid={Boolean(errorMessage) || undefined}
        aria-labelledby={`${id}-label`}
        contentClassName="nodrag nopan nowheel"
        disabled={disabled}
        id={id}
        suggestions={suggestions}
        value={segmentId}
        onChange={onChange}
      />
      {disabled && (
        <Text as="p" id={`${id}-locked`} size="sm" tone="secondary">
          Turn off automation to edit trigger
        </Text>
      )}
      {errorMessage && <FieldError id={`${id}-error`}>{errorMessage}</FieldError>}
    </Stack>
  );
}
