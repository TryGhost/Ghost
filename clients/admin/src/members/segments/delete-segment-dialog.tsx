import {
  type Segment,
  useDeleteSegment,
  useReadSegmentUsage,
} from '@tryghost/admin-x-framework/api/segments';
import { Link } from '@tryghost/admin-x-framework';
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
import { Fragment, useState } from 'react';
import { useSegmentAutomations } from '@/automations/api';
import { type SegmentWriteFailure, segmentWriteFailure } from './segment-write-failure';
import { type UsedByPost, UsedIn } from './used-in';

function SegmentInUse({ segment, posts }: { segment: Segment; posts: UsedByPost[] }) {
  return (
    <>
      <AlertDialogHeader>
        <AlertDialogTitle>“{segment.name}” is in use</AlertDialogTitle>
        <AlertDialogDescription>
          It can’t be deleted while it’s used in <UsedIn posts={posts} />. Unschedule{' '}
          {posts.length === 1 ? 'it' : 'them'} or wait until{' '}
          {posts.length === 1 ? 'its email is' : 'their emails are'} sent.
        </AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogCancel>Close</AlertDialogCancel>
      </AlertDialogFooter>
    </>
  );
}

function SegmentInActiveAutomations({
  segment,
  automations,
}: {
  segment: Segment;
  automations: { id: string; name: string }[];
}) {
  const links = automations.map((automation, index) => (
    <Fragment key={automation.id}>
      {index > 0 && ', '}
      <Link
        className="font-semibold underline underline-offset-4"
        to={`/automations/${automation.id}`}
      >
        {automation.name}
      </Link>
    </Fragment>
  ));
  return (
    <>
      <AlertDialogHeader>
        <AlertDialogTitle>“{segment.name}” is in use</AlertDialogTitle>
        <AlertDialogDescription>
          {automations.length === 1 ? (
            <>
              It can’t be deleted while it’s the trigger for the active automation {links}. Turn off
              the automation first.
            </>
          ) : (
            <>
              It can’t be deleted while it’s the trigger for these active automations: {links}. Turn
              them off first.
            </>
          )}
        </AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogCancel>Close</AlertDialogCancel>
      </AlertDialogFooter>
    </>
  );
}

interface DeleteSegmentDialogProps {
  segment: Segment;
  onOpenChange: (open: boolean) => void;
  onDeleting: (deleting: boolean) => void;
  onDeleted: () => void;
  onGone: () => void;
}

interface ConfirmSegmentDeleteProps extends DeleteSegmentDialogProps {
  usageLoading: boolean;
  onRefused: () => void;
}

function ConfirmSegmentDelete({
  segment,
  usageLoading,
  onOpenChange,
  onDeleting,
  onDeleted,
  onGone,
  onRefused,
}: ConfirmSegmentDeleteProps) {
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
      onRefused();
    }
  };

  return (
    <>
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
        <Button
          disabled={isPending || usageLoading}
          variant="destructive"
          onClick={() => void confirm()}
        >
          {isPending ? 'Deleting…' : 'Delete segment'}
        </Button>
      </AlertDialogFooter>
    </>
  );
}

export function DeleteSegmentDialog({
  onOpenChange,
  onDeleting,
  ...props
}: DeleteSegmentDialogProps) {
  const [deleting, setDeleting] = useState(false);
  const usage = useReadSegmentUsage(props.segment.id, { defaultErrorHandler: false, gcTime: 0 });
  const usedBy = usage.data?.segments[0]?.usage?.posts ?? [];
  const segmentAutomations = useSegmentAutomations({ segmentId: props.segment.id, enabled: true });

  return (
    <AlertDialog open onOpenChange={(next) => !deleting && onOpenChange(next)}>
      <AlertDialogContent data-testid="delete-segment-dialog">
        {usedBy.length > 0 && <SegmentInUse posts={usedBy} segment={props.segment} />}
        {usedBy.length === 0 && segmentAutomations.automations.length > 0 && (
          <SegmentInActiveAutomations
            automations={segmentAutomations.automations}
            segment={props.segment}
          />
        )}
        {usedBy.length === 0 && segmentAutomations.automations.length === 0 && (
          <ConfirmSegmentDelete
            {...props}
            usageLoading={usage.isFetching || segmentAutomations.isFetching}
            onDeleting={(next) => {
              setDeleting(next);
              onDeleting(next);
            }}
            onOpenChange={onOpenChange}
            onRefused={() => {
              void usage.refetch();
              void segmentAutomations.refetch();
            }}
          />
        )}
      </AlertDialogContent>
    </AlertDialog>
  );
}
