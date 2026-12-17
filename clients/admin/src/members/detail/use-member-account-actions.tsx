import { useState } from 'react';
import { LucideIcon } from '@tryghost/shade/utils';
import { toast } from 'sonner';
import {
  type Member,
  useEnableMemberCommenting,
  useMembersFetching,
} from '@tryghost/admin-x-framework/api/members';
import { getMemberCommentingActionLabel, isMemberCommentingDisabled } from './member-commenting';
import MemberDisableCommentingModal from './member-disable-commenting-modal';
import MemberImpersonateModal from './member-impersonate-modal';
import MemberLogoutModal from './member-logout-modal';

type AccountDialog = 'impersonate' | 'logout' | 'disableCommenting';

// Both the profile gear and the list menu act on a single member. Keep dialog state
// outside the virtual rows so it survives a row scrolling out of view.
export function useMemberAccountActions(onDelete: (member: Member) => void) {
  const [dialog, setDialog] = useState<{ action: AccountDialog; member: Member } | null>(null);
  const enableCommenting = useEnableMemberCommenting();
  const membersRefetching = useMembersFetching();
  // Keep the action disabled until the member's can_comment flag has refreshed.
  const commentingBusy =
    enableCommenting.isPending || (enableCommenting.isSuccess && membersRefetching);

  async function enable(member: Member) {
    try {
      await enableCommenting.mutateAsync({ id: member.id });
      toast.success(
        `Commenting has been enabled for ${member.name || member.email || 'this member'}.`,
      );
    } catch {
      toast.error('Couldn’t enable commenting. Please try again.');
    }
  }

  function actions(member: Member) {
    const disabled = isMemberCommentingDisabled(member);
    return [
      {
        testId: 'member-actions-impersonate',
        separated: true,
        label: 'Impersonate',
        icon: <LucideIcon.LogIn aria-hidden="true" />,
        onSelect: () => setDialog({ action: 'impersonate', member }),
      },
      {
        testId: 'member-actions-logout',
        label: 'Sign out of all devices',
        icon: <LucideIcon.LogOut aria-hidden="true" />,
        onSelect: () => setDialog({ action: 'logout', member }),
      },
      {
        testId: 'member-actions-commenting',
        label: getMemberCommentingActionLabel(member),
        icon: disabled ? (
          <LucideIcon.MessageCircle aria-hidden="true" />
        ) : (
          <LucideIcon.MessageCircleOff aria-hidden="true" />
        ),
        disabled: commentingBusy,
        onSelect: () =>
          disabled ? void enable(member) : setDialog({ action: 'disableCommenting', member }),
      },
      {
        testId: 'member-actions-delete',
        label: 'Delete member',
        icon: <LucideIcon.Trash2 aria-hidden="true" />,
        separated: true,
        destructive: true,
        onSelect: () => onDelete(member),
      },
    ];
  }

  const close = () => setDialog(null);
  function renderDialog() {
    switch (dialog?.action) {
      case 'impersonate':
        return (
          <MemberImpersonateModal
            identity={dialog.member.email || dialog.member.name || 'this member'}
            memberId={dialog.member.id}
            open
            onOpenChange={close}
          />
        );
      case 'logout':
        return <MemberLogoutModal member={dialog.member} open onOpenChange={close} />;
      case 'disableCommenting':
        return <MemberDisableCommentingModal member={dialog.member} open onOpenChange={close} />;
    }
    return null;
  }

  return { actions, dialog: renderDialog() };
}
