import {
  type Segment,
  useEditSegment,
  useInvalidateSegments,
} from '@tryghost/admin-x-framework/api/segments';
import { useHandleError } from '@tryghost/admin-x-framework/hooks';
import { Button, Input, Popover, PopoverContent, PopoverTrigger } from '@tryghost/shade/components';
import { PageHeader } from '@tryghost/shade/patterns';
import { Inline, Stack } from '@tryghost/shade/primitives';
import { LucideIcon } from '@tryghost/shade/utils';
import { useState } from 'react';
import { MEMBER_VIEW_NAME_MAX_LENGTH } from '@/members/hooks/use-member-views';
import { DeleteSegmentDialog } from './delete-segment-dialog';
import { segmentWriteFailure } from './segment-write-failure';

interface SegmentEditRowProps {
  segment: Segment;
  isPending: boolean;
  onSave: (name: string) => Promise<string | null>;
  onClose: () => void;
  onDeleteRequest: () => void;
}

function SegmentEditRow({
  segment,
  isPending,
  onSave,
  onClose,
  onDeleteRequest,
}: SegmentEditRowProps) {
  const [name, setName] = useState(segment.name);
  const [error, setError] = useState('');

  const save = async () => {
    if (isPending) {
      return;
    }
    if (!name.trim()) {
      setError('Name is required');
      return;
    }
    const refusal = await onSave(name.trim());
    if (refusal) {
      setError(refusal);
    }
  };

  return (
    <Stack className="pt-1 pb-2" gap="sm">
      <Input
        aria-label="Segment name"
        className="h-7 rounded-control-sm! px-2 text-sm"
        disabled={isPending}
        maxLength={MEMBER_VIEW_NAME_MAX_LENGTH}
        type="text"
        value={name}
        autoFocus
        onChange={(event) => {
          setName(event.target.value);
          setError('');
        }}
        onFocus={(event) => event.target.select()}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
            event.preventDefault();
            void save();
          }
        }}
      />
      {error && (
        <span className="text-xs text-destructive" role="alert">
          {error}
        </span>
      )}
      <Inline justify="between">
        <Button
          className="h-6 gap-1 px-1.5 text-xs text-destructive hover:bg-destructive/5 hover:text-destructive"
          disabled={isPending}
          size="sm"
          variant="ghost"
          onClick={onDeleteRequest}
        >
          Delete
        </Button>
        <Inline gap="xs">
          <Button
            className="h-6 px-2 text-xs"
            disabled={isPending}
            size="sm"
            variant="outline"
            onClick={onClose}
          >
            Cancel
          </Button>
          <Button
            className="h-6 px-2 text-xs"
            disabled={isPending}
            loading={isPending}
            size="sm"
            onClick={() => void save()}
          >
            Save
          </Button>
        </Inline>
      </Inline>
    </Stack>
  );
}

interface EditSegmentButtonProps {
  segment: Segment;
  onDeleting: (deleting: boolean) => void;
  onDeleted: () => void;
  onGone: () => void;
}

export function EditSegmentButton({
  segment,
  onDeleting,
  onDeleted,
  onGone,
}: EditSegmentButtonProps) {
  const [open, setOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const invalidateSegments = useInvalidateSegments();
  const { mutateAsync: editSegment, isPending } = useEditSegment();
  const handleError = useHandleError();

  const markGone = () => {
    invalidateSegments();
    onGone();
  };

  const rename = async (name: string): Promise<string | null> => {
    try {
      await editSegment({ id: segment.id, name });
      setOpen(false);
      return null;
    } catch (err) {
      const failure = segmentWriteFailure(err, 'edit');
      if (failure.isGone) {
        setOpen(false);
        markGone();
        return null;
      }
      if (failure.report) {
        handleError(err, { withToast: false, displayedMessage: failure.message });
      }
      return failure.message;
    }
  };

  return (
    <>
      <Popover open={open} onOpenChange={(next) => !isPending && setOpen(next)}>
        <PopoverTrigger asChild>
          <PageHeader.Action data-testid="edit-segment" label="Edit segment">
            <LucideIcon.ChartPie />
            <span className="hidden sm:inline in-data-[large-title-host]:sm:max-lg:hidden">
              Edit segment
            </span>
          </PageHeader.Action>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-72 px-2 pt-1 pb-0" collisionPadding={16}>
          <SegmentEditRow
            key={segment.id}
            isPending={isPending}
            segment={segment}
            onClose={() => setOpen(false)}
            onDeleteRequest={() => {
              setOpen(false);
              setDeleting(true);
            }}
            onSave={rename}
          />
        </PopoverContent>
      </Popover>
      {deleting && (
        <DeleteSegmentDialog
          segment={segment}
          onDeleted={onDeleted}
          onDeleting={onDeleting}
          onGone={markGone}
          onOpenChange={setDeleting}
        />
      )}
    </>
  );
}
