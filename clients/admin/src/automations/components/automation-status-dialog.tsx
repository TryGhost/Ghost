import type { AutomationStatus } from '@tryghost/admin-x-framework/api/automations';
import { type ReactNode, useId, useState } from 'react';
import { useMembersCount } from '@tryghost/admin-x-framework/api/members';
import { useBrowseSegments } from '@tryghost/admin-x-framework/api/segments';
import { escapeNqlString } from '@tryghost/nql-string';
import { formatNumber } from '@tryghost/shade/utils';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Checkbox,
  Field,
  FieldLabel,
  LoadingIndicator,
} from '@tryghost/shade/components';

export interface PublishOptions {
  /** Whether members already in the trigger's segment are enrolled too. */
  includeExistingMembers: boolean;
}

interface AutomationStatusDialogProps {
  triggerLabel?: { id: string; name?: string };
  triggerSegmentId?: string;
  status: AutomationStatus;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: (options: PublishOptions) => void;
  isPending: boolean;
  isError: boolean;
  onCloseAutoFocus?: (event: Event) => void;
}

const LabelPublishDescription = ({ id, name }: { id: string; name?: string }) => {
  const { count } = useMembersCount(`labels.id:${escapeNqlString(id)}`);
  const label = name ? (
    <>
      the <strong>{name}</strong> label
    </>
  ) : (
    'the selected label'
  );
  const existingLabel = name ? <strong>{name}</strong> : 'with the selected label';
  let existingMembers: ReactNode = null;
  if (count === null) {
    existingMembers = 'Members';
  } else if (count !== 0) {
    existingMembers = (
      <>
        The <strong>{formatNumber(count)}</strong> {count === 1 ? 'member' : 'members'}
      </>
    );
  }

  return (
    <AlertDialogDescription asChild>
      <div>
        <p>
          Once published, your automation goes live. Members who get {label} from now on will be
          enrolled automatically.
        </p>
        {existingMembers && (
          <p className="mt-3">
            {existingMembers} already labeled {existingLabel} will not be enrolled.
          </p>
        )}
      </div>
    </AlertDialogDescription>
  );
};

export const SegmentPublishDescription = ({
  id,
  includeExisting,
  onIncludeExistingChange,
}: {
  id: string;
  includeExisting: boolean;
  onIncludeExistingChange: (includeExisting: boolean) => void;
}) => {
  const checkboxId = useId();
  const { data } = useBrowseSegments({ defaultErrorHandler: false });
  const segment = data?.segments.find((candidate) => candidate.id === id);
  const { count } = useMembersCount(segment?.filter);
  const segmentName = segment ? (
    <>
      the <strong>{segment.name}</strong> segment
    </>
  ) : (
    'the selected segment'
  );
  let existingMembers: ReactNode = 'members';
  if (count !== null) {
    existingMembers = (
      <>
        <strong>{formatNumber(count)}</strong> {count === 1 ? 'member' : 'members'}
      </>
    );
  }

  return (
    <>
      <AlertDialogDescription>
        Once published, your automation goes live. Members who join {segmentName} from now on will
        be enrolled automatically.
      </AlertDialogDescription>
      {count !== 0 && (
        <Field className="mt-3" orientation="horizontal">
          <Checkbox
            checked={includeExisting}
            id={checkboxId}
            onCheckedChange={(checked) => onIncludeExistingChange(checked === true)}
          />
          <FieldLabel className="font-normal" htmlFor={checkboxId}>
            <span>Also enroll the {existingMembers} already in this segment</span>
          </FieldLabel>
        </Field>
      )}
    </>
  );
};

const AutomationStatusDialog = ({
  triggerLabel,
  triggerSegmentId,
  status,
  open,
  onOpenChange,
  onConfirm,
  isPending,
  isError,
  onCloseAutoFocus,
}: AutomationStatusDialogProps) => {
  // Each publish starts with existing members left out.
  const [includeExisting, setIncludeExisting] = useState(false);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setIncludeExisting(false);
    }
  }
  const { title, description, buttonLabel, pendingLabel } = (() => {
    switch (status) {
      case 'active':
        return {
          title: 'Start your automation?',
          description:
            'Once published, your automation goes live. Any member who meets the trigger will be enrolled automatically.',
          buttonLabel: 'Publish',
          pendingLabel: 'Publishing...',
        };
      case 'inactive':
        return {
          title: 'Turn off automation?',
          description:
            'Your automation will no longer run, and any members currently in progress will be removed.',
          buttonLabel: 'Turn off',
          pendingLabel: 'Turning off...',
        };
      case 'archived':
        return {
          title: 'Archive automation?',
          description:
            'Your automation will no longer run, and any members currently in progress will be removed.',
          buttonLabel: 'Archive',
          pendingLabel: 'Archiving...',
        };
      default: {
        const _exhaustive: never = status;
        throw new Error(`Unknown automation status: ${String(_exhaustive)}`);
      }
    }
  })();

  return (
    <AlertDialog open={open} onOpenChange={(nextOpen) => !isPending && onOpenChange(nextOpen)}>
      <AlertDialogContent onCloseAutoFocus={onCloseAutoFocus}>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          {status === 'active' && triggerLabel && <LabelPublishDescription {...triggerLabel} />}
          {status === 'active' && triggerSegmentId && (
            <SegmentPublishDescription
              id={triggerSegmentId}
              includeExisting={includeExisting}
              onIncludeExistingChange={setIncludeExisting}
            />
          )}
          {!(status === 'active' && (triggerLabel || triggerSegmentId)) && (
            <AlertDialogDescription>{description}</AlertDialogDescription>
          )}
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={isPending}>Cancel</AlertDialogCancel>
          <Button
            disabled={isPending}
            variant={isError ? 'destructive' : 'default'}
            onClick={() => onConfirm({ includeExistingMembers: includeExisting })}
          >
            {isPending ? (
              <>
                <LoadingIndicator color="light" size="sm" />
                <span className="sr-only">{pendingLabel}</span>
              </>
            ) : isError ? (
              'Retry'
            ) : (
              buttonLabel
            )}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};

export default AutomationStatusDialog;
