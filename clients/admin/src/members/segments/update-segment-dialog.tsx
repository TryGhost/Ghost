import { useMembersCount } from '@tryghost/admin-x-framework/api/members';
import {
  type Segment,
  useEditSegment,
  useReadSegmentUsage,
} from '@tryghost/admin-x-framework/api/segments';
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
import { formatNumber } from '@tryghost/shade/utils';
import { type ReactNode, useState } from 'react';
import { useSegmentAutomations } from '@/automations/api';
import { segmentWriteFailure } from './segment-write-failure';
import { type UsedByPost, UsedIn } from './used-in';

const count = (members: number | null) => (members === null ? '…' : formatNumber(members));

interface UpdateSegmentDialogProps {
  segment: Segment;
  nextFilter: string;
  onOpenChange: (open: boolean) => void;
  onUpdated: () => void;
}

interface ConfirmSegmentUpdateProps extends UpdateSegmentDialogProps {
  usageLoading: boolean;
  children: ReactNode;
}

function StartsAndStopsAutomations({
  segment,
  automations,
}: {
  segment: Segment;
  automations: { id: string; name: string }[];
}) {
  if (automations.length === 1) {
    return (
      <p>
        <strong>{segment.name}</strong> is the trigger for the active automation{' '}
        <strong>{automations[0].name}</strong>. Members who newly match will start this automation,
        and members who no longer match will stop early.
      </p>
    );
  }
  return (
    <p>
      <strong>{segment.name}</strong> is the trigger for{' '}
      <strong>{automations.length} active automations</strong>. Members who newly match will start
      these automations, and members who no longer match will stop early.
    </p>
  );
}

function FollowsTheChange({ posts }: { posts: UsedByPost[] }) {
  return (
    <p>
      It’s used in <UsedIn posts={posts} />, which will follow the change.
    </p>
  );
}

function ConfirmSegmentUpdate({
  segment,
  nextFilter,
  usageLoading,
  onOpenChange,
  onUpdated,
  children,
}: ConfirmSegmentUpdateProps) {
  const [error, setError] = useState('');
  const { mutateAsync: editSegment, isPending } = useEditSegment();
  const handleError = useHandleError();
  const { count: before } = useMembersCount(segment.filter);
  const { count: after } = useMembersCount(nextFilter);

  const confirm = async () => {
    try {
      await editSegment({ id: segment.id, filter: nextFilter });
      onOpenChange(false);
      onUpdated();
    } catch (err) {
      const failure = segmentWriteFailure(err, 'edit');
      if (failure.report) {
        handleError(err, { withToast: false, displayedMessage: failure.message });
      }
      setError(failure.message);
    }
  };

  return (
    <AlertDialog open onOpenChange={(next) => !isPending && onOpenChange(next)}>
      <AlertDialogContent data-testid="update-segment-dialog">
        <AlertDialogHeader>
          <AlertDialogTitle>Update “{segment.name}”?</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <Stack gap="md">
              <p>
                This changes the segment from <strong>{count(before)}</strong> to{' '}
                <strong>{count(after)}</strong> {after === 1 ? 'member' : 'members'}.
              </p>
              {children}
              {error && (
                <Text className="text-destructive" role="alert" size="sm">
                  {error}
                </Text>
              )}
            </Stack>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={isPending}>Cancel</AlertDialogCancel>
          <Button disabled={isPending || usageLoading} onClick={() => void confirm()}>
            {isPending ? 'Updating…' : 'Update segment'}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function UpdateSegmentDialog(props: UpdateSegmentDialogProps) {
  const usage = useReadSegmentUsage(props.segment.id, { defaultErrorHandler: false, gcTime: 0 });
  const usedBy = usage.data?.segments[0]?.usage?.posts ?? [];
  const triggers = useSegmentAutomations({ segmentId: props.segment.id, enabled: true });

  return (
    <ConfirmSegmentUpdate {...props} usageLoading={usage.isFetching || triggers.isLoading}>
      {usedBy.length > 0 && <FollowsTheChange posts={usedBy} />}
      {triggers.automations.length > 0 && (
        <StartsAndStopsAutomations automations={triggers.automations} segment={props.segment} />
      )}
    </ConfirmSegmentUpdate>
  );
}
