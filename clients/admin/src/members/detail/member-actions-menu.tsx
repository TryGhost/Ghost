import MemberDeleteModal from './member-delete-modal';
import { useMemberAccountActions } from './use-member-account-actions';
import { useNavigate } from '@tryghost/admin-x-framework';
import React from 'react';
import { MemberMapContext } from './member-map-context';
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@tryghost/shade/components';
import { cn, LucideIcon } from '@tryghost/shade/utils';
import { canManageMembers } from '@tryghost/admin-x-framework/api/users';
import { useCurrentUser } from '@tryghost/admin-x-framework/api/current-user';
import type { Member } from '@tryghost/admin-x-framework/api/members';

interface MemberActionsMenuProps {
  member: Member;
  /**
   * Called just before an action modal navigates the user away (delete →
   * `/members`) — parent flips its unsaved-changes bypass so the discard
   * dialog doesn't intercept the redirect for a member that no longer exists.
   */
  allowLeaveWithUnsavedChanges: () => void;
}

/**
 * The "Actions" gear menu in the member-detail header. Gated on `canManageMembers`
 * (contributors don't see it) and holds every member-level action modal:
 * Impersonate, Sign out of all devices, Disable/Enable commenting, Delete member.
 */
const MemberActionsMenu: React.FC<MemberActionsMenuProps> = ({
  member,
  allowLeaveWithUnsavedChanges,
}) => {
  const mapVisible = React.useContext(MemberMapContext);
  const { data: currentUser } = useCurrentUser();
  const navigate = useNavigate();
  const [showDelete, setShowDelete] = React.useState(false);
  const account = useMemberAccountActions(() => setShowDelete(true));

  if (!currentUser || !canManageMembers(currentUser)) {
    return null;
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            aria-label="Actions"
            className={cn('size-(--control-height)', mapVisible && 'bg-background')}
            data-testid="member-actions"
            size="icon"
            variant={mapVisible ? 'outline' : 'subtle'}
          >
            <LucideIcon.Ellipsis size={16} />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {account.actions(member).map((action, index) => (
            <React.Fragment key={action.testId}>
              {index > 0 && action.separated && <DropdownMenuSeparator />}
              <DropdownMenuItem
                className={
                  action.destructive ? 'text-destructive focus:text-destructive' : undefined
                }
                data-testid={action.testId}
                disabled={action.disabled}
                onSelect={action.onSelect}
              >
                {action.icon}
                {action.label}
              </DropdownMenuItem>
            </React.Fragment>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>

      {account.dialog}
      <MemberDeleteModal
        member={member}
        open={showDelete}
        onDeleted={() => {
          allowLeaveWithUnsavedChanges();
          navigate('/members');
        }}
        onOpenChange={setShowDelete}
      />
    </>
  );
};

export default MemberActionsMenu;
