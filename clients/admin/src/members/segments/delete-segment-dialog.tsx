import {
  type Segment,
  useDeleteSegment,
  useReadSegmentUsage,
} from '@tryghost/admin-x-framework/api/segments';
import { Link } from '@tryghost/admin-x-framework';
import { useHandleError } from '@tryghost/admin-x-framework/hooks';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
} from '@tryghost/shade/components';
import { Stack, Text } from '@tryghost/shade/primitives';
import { Fragment, type ReactNode, useState } from 'react';
import { useSegmentAutomations } from '@/automations/api';
import { useFakeSegmentInUse } from './prototype/fake-states';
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

/** Why a segment that triggers active automations can't be deleted, naming them. */
export function SegmentTriggersAutomationsText({
  segment,
  automations,
}: {
  segment: Segment;
  automations: { id: string; name: string }[];
}) {
  if (automations.length === 1) {
    return (
      <>
        <strong>{segment.name}</strong> is the trigger for the active automation{' '}
        <strong>{automations[0].name}</strong>. Turn off the automation to delete this segment.
      </>
    );
  }
  return (
    <>
      <strong>{segment.name}</strong> is the trigger for the active automations{' '}
      {automations.map(({ id, name }, index) => (
        <Fragment key={id}>
          {index > 0 && (index === automations.length - 1 ? ' and ' : ', ')}
          <strong>{name}</strong>
        </Fragment>
      ))}
      . Turn off these automations to delete this segment.
    </>
  );
}

/** For a segment that triggers active automations, which stop it being deleted. */
function SegmentTriggersAutomations({
  segment,
  automations,
}: {
  segment: Segment;
  automations: { id: string; name: string }[];
}) {
  return (
    <>
      <AlertDialogHeader>
        <AlertDialogTitle>Can&apos;t delete segment</AlertDialogTitle>
        <AlertDialogDescription>
          <SegmentTriggersAutomationsText automations={automations} segment={segment} />
        </AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogCancel>Close</AlertDialogCancel>
        <AlertDialogAction asChild>
          {automations.length === 1 ? (
            <Link to={`/automations/${automations[0].id}`}>Go to automation</Link>
          ) : (
            <Link to="/automations">Go to automations</Link>
          )}
        </AlertDialogAction>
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
  const triggers = useSegmentAutomations({ segmentId: props.segment.id, enabled: true });
  const fakeTriggers = useFakeSegmentInUse();
  const triggeredAutomations = fakeTriggers.length > 0 ? fakeTriggers : triggers.automations;

  let content: ReactNode;
  if (usedBy.length > 0) {
    content = <SegmentInUse posts={usedBy} segment={props.segment} />;
  } else if (triggeredAutomations.length > 0) {
    content = (
      <SegmentTriggersAutomations automations={triggeredAutomations} segment={props.segment} />
    );
  } else {
    content = (
      <ConfirmSegmentDelete
        {...props}
        usageLoading={usage.isFetching || triggers.isLoading}
        onDeleting={(next) => {
          setDeleting(next);
          onDeleting(next);
        }}
        onOpenChange={onOpenChange}
        onRefused={() => {
          void usage.refetch();
          void triggers.refetch();
        }}
      />
    );
  }

  return (
    <AlertDialog open onOpenChange={(next) => !deleting && onOpenChange(next)}>
      <AlertDialogContent data-testid="delete-segment-dialog">{content}</AlertDialogContent>
    </AlertDialog>
  );
}
