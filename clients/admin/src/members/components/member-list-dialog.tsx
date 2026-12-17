import { useState, useEffect } from 'react';
import { type Member, useEditMember, useMember } from '@tryghost/admin-x-framework/api/members';
import { useHandleError } from '@tryghost/admin-x-framework/hooks';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@tryghost/shade/components';
import { toast } from 'sonner';
import { useMemberLabelAutomations } from '@/automations/api';
import { MemberLabelAutomationDialog } from '@/members/detail/member-label-automation-dialog';
import { getMemberEditableSlice } from '@/members/detail/member-detail-edit';
import MemberLabelsField from '@/members/detail/member-labels-field';
import MemberDeleteModal from '@/members/detail/member-delete-modal';
import { UnsubscribeModal } from './bulk-action-modals/unsubscribe-modal';

export type MemberListDialogProps = {
  action: 'labels' | 'unsubscribe' | 'delete';
  memberId: string;
  onClose: () => void;
};

type MemberDialogProps = {
  member: Member;
  onClose: () => void;
};

// Read the full record once before editing relationships or offering Stripe cancellation.
// Do not keep a live query for a record we might delete.
export function MemberListDialog({ action, memberId, onClose }: MemberListDialogProps) {
  const { data, isFetchedAfterMount, isError, refetch } = useMember(memberId, {
    enabled: false,
    searchParams: { include: 'tiers' },
    defaultErrorHandler: false,
  });
  useEffect(() => {
    void refetch({ cancelRefetch: false });
  }, [refetch]);
  const member = data?.members[0];

  if (!isFetchedAfterMount || isError || !member) {
    return (
      <Dialog open onOpenChange={onClose}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {isFetchedAfterMount ? 'Couldn’t load member' : 'Loading member…'}
            </DialogTitle>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  switch (action) {
    case 'delete':
      return <MemberDeleteModal member={member} open onOpenChange={onClose} />;
    case 'labels':
      return <EditMemberLabels member={member} onClose={onClose} />;
    case 'unsubscribe':
      return <UnsubscribeMember member={member} onClose={onClose} />;
  }
}

function UnsubscribeMember({ member, onClose }: MemberDialogProps) {
  const edit = useEditMember();
  const newsletters = member.newsletters ?? [];
  const identity = member.email || member.name || 'this member';

  function unsubscribe(ids: string[] | null) {
    const remaining = newsletters
      .filter(({ id }) => ids && !ids.includes(id))
      .map(({ id }) => ({ id }));
    edit.mutate(
      { id: member.id, newsletters: remaining },
      {
        onSuccess: () => {
          toast.success(`${identity} was unsubscribed.`);
          onClose();
        },
        onError: () => toast.error('Couldn’t unsubscribe member. Please try again.'),
      },
    );
  }

  return (
    <UnsubscribeModal
      isLoading={edit.isPending}
      memberCount={1}
      memberIdentity={identity}
      newsletters={newsletters}
      open
      onConfirm={unsubscribe}
      onOpenChange={onClose}
    />
  );
}

function EditMemberLabels({ member, onClose }: MemberDialogProps) {
  const [labels, setLabels] = useState(() => getMemberEditableSlice(member).labels);
  const [checking, setChecking] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const edit = useEditMember();
  const handleError = useHandleError();
  const saved = new Set(member.labels?.map(({ name }) => name.trim().toLowerCase()));
  const added = labels.filter(({ name }) => !saved.has(name.trim().toLowerCase()));
  const lookup = useMemberLabelAutomations({
    memberId: member.id,
    labelNames: added.map(({ name }) => name),
    enabled: true,
  });
  const busy = checking || edit.isPending;
  const changed = added.length > 0 || labels.length !== saved.size;

  async function save() {
    if (busy) {
      return;
    }
    setChecking(true);
    try {
      const matches = await lookup.check();
      if (matches.length && !confirming) {
        setConfirming(true);
        return;
      }
      await edit.mutateAsync({ id: member.id, labels });
      toast.success('Labels updated');
      onClose();
    } catch (error) {
      handleError(error);
    } finally {
      setChecking(false);
    }
  }

  return (
    <>
      <Dialog open onOpenChange={() => !busy && onClose()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit labels</DialogTitle>
            <DialogDescription>{member.email || member.name || 'This member'}</DialogDescription>
          </DialogHeader>
          <MemberLabelsField disabled={busy} labels={labels} onChange={setLabels} />
          <DialogFooter>
            <Button disabled={busy} variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button disabled={!changed} loading={busy} onClick={() => void save()}>
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <MemberLabelAutomationDialog
        confirmLabel="Save"
        isLoading={lookup.isLoading}
        isSaving={busy}
        matches={lookup.matches}
        open={confirming}
        onConfirm={() => void save()}
        onOpenChange={(open) => !busy && setConfirming(open)}
      />
    </>
  );
}
