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
import { buildMemberDetailPath } from '@/members/member-detail-hash';

export function useMemberListActions(enabled: boolean, backPath?: string) {
  const { rememberTrigger, restoreFocus } = useListRowMenuFocus();
  const { data: user } = useCurrentUser();
  const navigate = useNavigate();
  const [dialog, setDialog] = useState<Omit<MemberListDialogProps, 'onClose'> | null>(null);
  const account = useMemberAccountActions((member) =>
    setDialog({ action: 'delete', memberId: member.id }),
  );
  const available = enabled && user && canManageMembers(user);

  function actions(member: Member): ListRowAction[] {
    if (!available) {
      return [];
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
        label: 'Open in new tab',
        icon: <LucideIcon.ExternalLink />,
        onSelect: () =>
          window.open(`#${buildMemberDetailPath(id, backPath)}`, '_blank', 'noopener'),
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

  const dialogOpen = !!(dialog || account.dialog);
  useEffect(() => {
    if (!dialogOpen) {
      restoreFocus();
    }
  }, [dialogOpen, restoreFocus]);

  return {
    actions,
    rememberTrigger,
    dialog:
      available &&
      (dialog ? (
        <MemberListDialog key={dialog.memberId} {...dialog} onClose={() => setDialog(null)} />
      ) : (
        account.dialog
      )),
  };
}
