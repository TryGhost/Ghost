import { type Segment, useDeleteSegment } from '@tryghost/admin-x-framework/api/segments';
import { useHandleError } from '@tryghost/admin-x-framework/hooks';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
} from '@tryghost/shade/components';
import { Stack, Text } from '@tryghost/shade/primitives';
import { useState } from 'react';
import { type SegmentWriteFailure, segmentWriteFailure } from './segment-write-failure';

interface DeleteSegmentDialogProps {
  segment: Segment;
  onOpenChange: (open: boolean) => void;
  onDeleting: (deleting: boolean) => void;
  onDeleted: () => void;
  onGone: () => void;
}

export function DeleteSegmentDialog({
  segment,
  onOpenChange,
  onDeleting,
  onDeleted,
  onGone,
}: DeleteSegmentDialogProps) {
  const [failure, setFailure] = useState<SegmentWriteFailure | null>(null);
  const { mutateAsync: deleteSegment, isPending } = useDeleteSegment();
  const handleError = useHandleError();

  const confirm = async () => {
    onDeleting(true);
    try {
      await deleteSegment(segment.id);
      onOpenChange(false);
      onDeleted();
    } catch (err) {
      onDeleting(false);
      const refusal = segmentWriteFailure(err, 'delete');
      if (refusal.isGone) {
        onOpenChange(false);
        onGone();
        return;
      }
      if (refusal.report) {
        handleError(err, { withToast: false, displayedMessage: refusal.message });
      }
      setFailure(refusal);
    }
  };

  return (
    <AlertDialog open onOpenChange={(next) => !isPending && onOpenChange(next)}>
      <AlertDialogContent data-testid="delete-segment-dialog">
        <AlertDialogHeader>
          <AlertDialogTitle>Delete “{segment.name}”?</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <Stack gap="sm">
              <p>
                Deleting this segment removes it for all staff. Your members won’t be changed or
                removed.
              </p>
              {failure && (
                <Text className="text-destructive" role="alert" size="sm">
                  {failure.message}
                </Text>
              )}
            </Stack>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={isPending}>Cancel</AlertDialogCancel>
          <Button disabled={isPending} variant="destructive" onClick={() => void confirm()}>
            {isPending ? 'Deleting…' : 'Delete segment'}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
