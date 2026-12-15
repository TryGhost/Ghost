import { useTableSelection } from '@/shared/use-table-selection';
import { MemberBatchDialog, type MemberBatch } from './member-batch-dialog';
import { useListRowMenuFocus } from '@/shared/use-list-row-menu-focus';
import { useEffect, useState } from 'react';
import { useCurrentUser } from '@tryghost/admin-x-framework/api/current-user';
import { canManageMembers } from '@tryghost/admin-x-framework/api/users';
import { type Member } from '@tryghost/admin-x-framework/api/members';
import { useNavigate } from '@tryghost/admin-x-framework';
import { LucideIcon } from '@tryghost/shade/utils';
import { type ListRowAction } from '@/shared/list-row-menu';
import { copyListValue } from '@/shared/copy-list-value';
import { useMemberAccountActions } from '@/members/detail/use-member-account-actions';
import { MemberListDialog, type MemberListDialogProps } from './member-list-dialog';
import { isMemberCommentingDisabled } from '@/members/detail/member-commenting';

function getMemberBatchActions(members: Member[], open: (batch: MemberBatch) => void) {
  const actions: ListRowAction[] = [];
  const select = (action: MemberBatch['action']) => () => open({ action, members });
  actions.push(
    {
      label: 'Add label',
      icon: <LucideIcon.Tags />,
      onSelect: select('addLabel'),
    },
    { label: 'Remove label', icon: <LucideIcon.Tag />, onSelect: select('removeLabel') },
  );
  if (members.every((member) => member.subscribed)) {
    actions.push({
      label: 'Unsubscribe',
      icon: <LucideIcon.MailMinus />,
      onSelect: select('unsubscribe'),
    });
  }
  actions.push({
    label: 'Sign out of all devices',
    icon: <LucideIcon.LogOut />,
    separated: true,
    onSelect: select('logout'),
  });
  if (members.every(isMemberCommentingDisabled)) {
    actions.push({
      label: 'Enable commenting',
      icon: <LucideIcon.MessageCircle />,
      onSelect: select('enableCommenting'),
    });
  } else if (members.every((member) => !isMemberCommentingDisabled(member))) {
    actions.push({
      label: 'Disable commenting',
      icon: <LucideIcon.MessageCircleOff />,
      onSelect: select('disableCommenting'),
    });
  }
  actions.push({
    label: 'Delete members',
    icon: <LucideIcon.Trash2 />,
    separated: true,
    destructive: true,
    onSelect: select('delete'),
  });
  return actions;
}

export function useMemberListActions(enabled: boolean, members: Member[], scope: string) {
  const { rememberTrigger, restoreFocus } = useListRowMenuFocus();
  const { data: user } = useCurrentUser();
  const navigate = useNavigate();
  const [dialog, setDialog] = useState<Omit<MemberListDialogProps, 'onClose'> | null>(null);
  const account = useMemberAccountActions((member) =>
    setDialog({ action: 'delete', memberId: member.id }),
  );
  const available = enabled && !!user && canManageMembers(user);
  const [batch, setBatch] = useState<MemberBatch | null>(null);
  const dialogOpen = !!(dialog || account.dialog || batch);
  const selection = useTableSelection(members, {
    enabled: available,
    scope,
    suspended: dialogOpen,
  });
  const bulkActions =
    selection.selected.length > 1 ? getMemberBatchActions(selection.selected, setBatch) : null;

  function actions(member: Member): ListRowAction[] {
    if (!available) {
      return [];
    }

    if (bulkActions && selection.isSelected(member.id)) {
      return bulkActions;
    }

    const { email, id } = member;
    const items: ListRowAction[] = [];
    if (email) {
      items.push({
        label: 'Copy email address',
        icon: <LucideIcon.Mail />,
        onSelect: () => void copyListValue(email, 'Email address copied'),
      });
    }
    items.push(
      {
        label: 'View activity',
        icon: <LucideIcon.Activity />,
        onSelect: () => navigate(`/members-activity?member=${id}`),
      },
      {
        label: 'Edit labels',
        icon: <LucideIcon.Tags />,
        separated: true,
        onSelect: () => setDialog({ action: 'labels', memberId: id }),
      },
    );
    if (member.subscribed) {
      items.push({
        label: 'Unsubscribe',
        icon: <LucideIcon.MailMinus />,
        onSelect: () => setDialog({ action: 'unsubscribe', memberId: id }),
      });
    }
    return [...items, ...account.actions(member)];
  }

  useEffect(() => {
    if (!dialogOpen) {
      restoreFocus();
    }
  }, [dialogOpen, restoreFocus]);

  return {
    actions,
    forRow: selection.forRow,
    rememberTrigger,
    dialog:
      available &&
      (batch ? (
        <MemberBatchDialog
          batch={batch}
          onClose={() => setBatch(null)}
          onComplete={selection.keepOnly}
        />
      ) : dialog ? (
        <MemberListDialog key={dialog.memberId} {...dialog} onClose={() => setDialog(null)} />
      ) : (
        account.dialog
      )),
  };
}
