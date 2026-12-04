import { useId, useState } from 'react';
import { useBrowseSegments } from '@tryghost/admin-x-framework/api/segments';
import {
  Combobox,
  ComboboxContent,
  ComboboxTrigger,
  ComboboxValue,
  Command,
  CommandCheck,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  FieldError,
  Label,
} from '@tryghost/shade/components';
import { Stack, Text } from '@tryghost/shade/primitives';
import { LucideIcon } from '@tryghost/shade/utils';

type SegmentTriggerPickerProps = {
  deleted: boolean;
  disabled: boolean;
  errorMessage?: string;
  segmentId?: string;
  onChange: (segmentId: string) => void;
};

export function SegmentTriggerPicker({
  deleted,
  disabled,
  errorMessage,
  segmentId,
  onChange,
}: SegmentTriggerPickerProps) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const segments = useBrowseSegments({ defaultErrorHandler: false });

  const allSegments = segments.data?.segments ?? [];
  const query = search.trim().toLowerCase();
  const choices = query
    ? allSegments.filter((segment) => segment.name.toLowerCase().includes(query))
    : allSegments;

  const selectedName = allSegments.find((segment) => segment.id === segmentId)?.name;
  let displayName = 'Select a segment...';
  if (deleted) {
    displayName = '(segment deleted)';
  } else if (segmentId) {
    displayName =
      selectedName ?? (segments.isLoading ? 'Loading segment...' : 'Segment unavailable');
  }

  const changeOpen = (next: boolean) => {
    setOpen(next);
    if (!next) {
      setSearch('');
    }
  };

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
      <Combobox open={!disabled && open} modal onOpenChange={changeOpen}>
        <ComboboxTrigger
          aria-describedby={[
            `${id}-schedule`,
            disabled && `${id}-locked`,
            errorMessage && `${id}-error`,
          ]
            .filter(Boolean)
            .join(' ')}
          aria-invalid={Boolean(errorMessage) || undefined}
          aria-labelledby={`${id}-label`}
          className={disabled ? '[&>svg:last-child]:hidden' : undefined}
          disabled={disabled}
          id={id}
        >
          <ComboboxValue placeholder={!segmentId}>{displayName}</ComboboxValue>
          {disabled && <LucideIcon.Lock aria-hidden="true" className="ml-2 size-4 shrink-0" />}
        </ComboboxTrigger>
        <ComboboxContent className="nodrag nopan nowheel">
          <Command shouldFilter={false}>
            <CommandInput
              aria-label="Search segments"
              placeholder="Search segments..."
              value={search}
              onValueChange={setSearch}
            />
            <CommandList>
              <CommandGroup className="p-0">
                {choices.map((choice) => (
                  <CommandItem
                    key={choice.id}
                    value={choice.id}
                    onSelect={() => {
                      onChange(choice.id);
                      changeOpen(false);
                    }}
                  >
                    <Text className="truncate">{choice.name}</Text>
                    {choice.id === segmentId && <CommandCheck />}
                  </CommandItem>
                ))}
                {segments.isError && (
                  <CommandItem value="retry-segments" onSelect={() => void segments.refetch()}>
                    Retry loading segments
                  </CommandItem>
                )}
              </CommandGroup>
              {segments.isLoading && (
                <Text as="p" className="p-2" size="sm" tone="secondary">
                  Loading segments...
                </Text>
              )}
              {segments.isSuccess && choices.length === 0 && (
                <Text as="p" className="p-2" size="sm" tone="secondary">
                  {query ? 'No matching segments' : 'No segments yet'}
                </Text>
              )}
            </CommandList>
          </Command>
        </ComboboxContent>
      </Combobox>
      <Text as="p" id={`${id}-schedule`} size="sm" tone="secondary">
        Segment membership is checked every 24 hours.
      </Text>
      {disabled && (
        <Text as="p" id={`${id}-locked`} size="sm" tone="secondary">
          Turn off automation to edit trigger
        </Text>
      )}
      {errorMessage && <FieldError id={`${id}-error`}>{errorMessage}</FieldError>}
    </Stack>
  );
}
