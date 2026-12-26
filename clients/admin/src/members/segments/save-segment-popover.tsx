import type { Segment } from '@tryghost/admin-x-framework/api/segments';
import {
  Button,
  Field,
  FieldError,
  FieldGroup,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@tryghost/shade/components';
import { FilterBar } from '@tryghost/shade/patterns';
import { Stack, Text } from '@tryghost/shade/primitives';
import { useState } from 'react';
import { MEMBER_VIEW_NAME_MAX_LENGTH } from '@/members/hooks/use-member-views';
import { useCreateSegment } from './use-create-segment';

interface SaveSegmentFormProps {
  isPending: boolean;
  onSave: (name: string) => Promise<string | null>;
  onClose: () => void;
}

export function SaveSegmentForm({ isPending, onSave, onClose }: SaveSegmentFormProps) {
  const [name, setName] = useState('');
  const [error, setError] = useState('');

  const save = async () => {
    if (isPending) {
      return;
    }
    if (!name.trim()) {
      setError('Enter a name for the segment');
      return;
    }
    const refusal = await onSave(name.trim());
    if (refusal) {
      setError(refusal);
      return;
    }
    onClose();
  };

  return (
    <PopoverContent align="end" className="w-72" data-testid="save-segment-popover">
      <Stack gap="md">
        <Text as="h3" size="sm" weight="semibold">
          Save segment
        </Text>
        <FieldGroup className="gap-3">
          <Field data-invalid={Boolean(error) || undefined}>
            <Input
              aria-invalid={Boolean(error) || undefined}
              aria-label="Segment name"
              autoComplete="off"
              disabled={isPending}
              maxLength={MEMBER_VIEW_NAME_MAX_LENGTH}
              placeholder="Segment name"
              value={name}
              autoFocus
              onChange={(event) => {
                setName(event.target.value);
                setError('');
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  void save();
                }
              }}
            />
            {error && <FieldError>{error}</FieldError>}
          </Field>
        </FieldGroup>
        <Button
          className="w-full"
          disabled={isPending}
          variant={error ? 'destructive' : 'default'}
          onClick={() => void save()}
        >
          {isPending ? 'Saving…' : error ? 'Retry' : 'Save'}
        </Button>
      </Stack>
    </PopoverContent>
  );
}

interface SaveSegmentPopoverProps {
  filter: string;
  onCreated: (segment: Segment) => void;
}

export function SaveSegmentPopover({ filter, onCreated }: SaveSegmentPopoverProps) {
  const [open, setOpen] = useState(false);
  const { create, isPending } = useCreateSegment(onCreated);

  return (
    <Popover open={open} onOpenChange={(next) => !isPending && setOpen(next)}>
      <PopoverTrigger asChild>
        <FilterBar.Action variant="outline">Save segment</FilterBar.Action>
      </PopoverTrigger>
      {open && (
        <SaveSegmentForm
          key={filter}
          isPending={isPending}
          onClose={() => setOpen(false)}
          onSave={(name) => create(name, filter)}
        />
      )}
    </Popover>
  );
}
