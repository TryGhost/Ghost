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
import { useFakeSegmentInUse } from './prototype/fake-states';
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
  /** Active automations the segment triggers, which members starting or stopping matching affect. */
  automations: { id: string; name: string }[];
  children: ReactNode;
}

const members = (number: number | null) => (number === 1 ? 'member' : 'members');

/**
 * Who a filter change starts in the segment's automations, and who it stops early. Counts still
 * loading show as "…"; a count of none is left out.
 */
export function SegmentAutomationChangesText({
  segmentName,
  automations,
  starting,
  stopping,
}: {
  segmentName: string;
  automations: { id: string; name: string }[];
  starting: number | null;
  stopping: number | null;
}) {
  const single = automations.length === 1;
  const showStarting = starting !== 0;
  const showStopping = stopping !== 0;
  return (
    <p>
      <strong>{segmentName}</strong> is the trigger for{' '}
      {single ? (
        <>
          the active automation <strong>{automations[0].name}</strong>.
        </>
      ) : (
        <>{automations.length} active automations.</>
      )}
      {(showStarting || showStopping) && ' With these changes, '}
      {showStarting && (
        <>
          <strong>{count(starting)}</strong> {members(starting)} will start{' '}
          {single ? 'this automation' : 'these automations'}
        </>
      )}
      {showStarting && showStopping && ', and '}
      {showStopping && (
        <>
          <strong>{count(stopping)}</strong>
          {showStarting ? '' : ` ${members(stopping)}`} will stop early
        </>
      )}
      {(showStarting || showStopping) && '.'}
    </p>
  );
}

/**
 * Members in both the old and new filters are counted once, so the rest of each side is who
 * starts or stops.
 */
function AutomationChanges({
  segment,
  nextFilter,
  automations,
  before,
  after,
}: {
  segment: Segment;
  nextFilter: string;
  automations: { id: string; name: string }[];
  before: number | null;
  after: number | null;
}) {
  const { count: both } = useMembersCount(`(${segment.filter})+(${nextFilter})`);
  const known = before !== null && after !== null && both !== null;
  return (
    <SegmentAutomationChangesText
      automations={automations}
      segmentName={segment.name}
      starting={known ? after - both : null}
      stopping={known ? before - both : null}
    />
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
  automations,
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
              {automations.length > 0 && (
                <AutomationChanges
                  after={after}
                  automations={automations}
                  before={before}
                  nextFilter={nextFilter}
                  segment={segment}
                />
              )}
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
  const fakeTriggers = useFakeSegmentInUse();

  return (
    <ConfirmSegmentUpdate
      {...props}
      automations={fakeTriggers.length > 0 ? fakeTriggers : triggers.automations}
      usageLoading={usage.isFetching || triggers.isLoading}
    >
      {usedBy.length > 0 && <FollowsTheChange posts={usedBy} />}
    </ConfirmSegmentUpdate>
  );
}
