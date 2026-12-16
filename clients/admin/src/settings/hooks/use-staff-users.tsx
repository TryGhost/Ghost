import { type User, hasAdminAccess, useBrowseUsers } from '@tryghost/admin-x-framework/api/users';
import { type UserInvite, useBrowseInvites } from '@tryghost/admin-x-framework/api/invites';
import { useBrowseRoles } from '@tryghost/admin-x-framework/api/roles';
import { useGlobalData } from '@/settings/providers/global-data-context';
import { useStaffTwoFactorAvailable } from '@/settings/general/security/use-staff-two-factor';
import { useMemo } from 'react';

export type UsersHook = {
  totalUsers: number;
  totalInvites: number;
  users: User[];
  invites: UserInvite[];
  ownerUser: User;
  adminUsers: User[];
  editorUsers: User[];
  authorUsers: User[];
  contributorUsers: User[];
  currentUser: User | null;
  isLoading: boolean;
  hasNextPage?: boolean;
  invitesHasNextPage?: boolean;
  fetchNextPage: () => Promise<unknown>;
  fetchNextInvitePage: () => Promise<unknown>;
};

function getUsersByRole(users: User[], role: string): User[] {
  return users.filter((user) => {
    return user.roles.find((userRole) => {
      return userRole.name === role;
    });
  });
}

function getUsersByRoles(users: User[], roles: string[]): User[] {
  return users.filter((user) => {
    return user.roles.find((userRole) => {
      return roles.includes(userRole.name);
    });
  });
}

function getOwnerUser(users: User[]): User {
  return getUsersByRole(users, 'Owner')[0];
}

const useStaffUsers = (): UsersHook => {
  const { currentUser } = useGlobalData();
  // Two-step status only comes back for the Owner and Administrators
  const withTwoFactor = useStaffTwoFactorAvailable() && hasAdminAccess(currentUser);
  const {
    data: { users, meta, isEnd } = { users: [] },
    isLoading: usersLoading,
    fetchNextPage,
  } = useBrowseUsers(
    withTwoFactor ? { searchParams: { limit: '100', include: 'roles,two_factor' } } : undefined,
  );
  const {
    data: { invites, meta: invitesMeta, isEnd: invitesIsEnd } = { invites: [] },
    isLoading: invitesLoading,
    fetchNextPage: fetchNextInvitePage,
  } = useBrowseInvites();
  const { data: { roles } = {}, isLoading: rolesLoading } = useBrowseRoles();

  const ownerUser = useMemo(() => getOwnerUser(users), [users]);
  const adminUsers = useMemo(() => getUsersByRole(users, 'Administrator'), [users]);
  const editorUsers = useMemo(() => getUsersByRoles(users, ['Editor', 'Super Editor']), [users]);
  const authorUsers = useMemo(() => getUsersByRole(users, 'Author'), [users]);
  const contributorUsers = useMemo(() => getUsersByRole(users, 'Contributor'), [users]);
  const mappedInvites = useMemo(
    () =>
      invites.map((invite) => {
        const role = roles?.find((r) => {
          return invite.role_id === r.id;
        });
        return {
          ...invite,
          role: role?.name,
        };
      }),
    [invites, roles],
  );

  return {
    totalUsers: meta?.pagination.total || 0,
    totalInvites: invitesMeta?.pagination.total || 0,
    users,
    ownerUser,
    adminUsers,
    editorUsers,
    authorUsers,
    contributorUsers,
    currentUser,
    invites: mappedInvites,
    isLoading: usersLoading || invitesLoading || rolesLoading,
    hasNextPage: isEnd === false,
    invitesHasNextPage: invitesIsEnd === false,
    fetchNextPage,
    fetchNextInvitePage,
  };
};

export default useStaffUsers;
