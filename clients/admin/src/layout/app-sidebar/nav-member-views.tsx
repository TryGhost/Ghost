import { useCanChangeMemberViews } from '@/members/api';
import { useMemberSidebarViews, useMemberViewOrder } from './member-sidebar-views';
import { NavSavedViewList } from './nav-saved-view-list';

export function NavMemberViews() {
  const { views, move } = useMemberViewOrder(useMemberSidebarViews());
  const canReorder = useCanChangeMemberViews();

  return (
    <NavSavedViewList
      section="members"
      shownWhenFolded={5}
      views={views}
      onMove={canReorder ? move : undefined}
    />
  );
}
