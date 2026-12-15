import { useCurrentUser } from '@tryghost/admin-x-framework/api/current-user';
import { hasAdminAccess } from '@tryghost/admin-x-framework/api/users';
import { toast } from 'sonner';
import { useReorderPostViews } from '@/posts/api';
import { ORDER_NOT_SAVED_MESSAGE, useSavedViewOrder } from './hooks/use-saved-view-order';
import { NavSavedViewList } from './nav-saved-view-list';
import { type NavSavedView, NavSavedViews } from './nav-saved-views';

interface NavPostViewsProps {
  defaultViews: NavSavedView[];
  customViews: NavSavedView[];
}

/**
 * The built-in views always show, above the fold, and keep their place. Fewer saved views show than
 * under Members, so that the two lists are about as long.
 */
export function NavPostViews({ defaultViews, customViews }: NavPostViewsProps) {
  const { data: currentUser } = useCurrentUser();
  const reorder = useReorderPostViews();
  const { views, move } = useSavedViewOrder(customViews, (ordered) =>
    reorder(ordered.map((view) => view.name)).catch(() => {
      toast.error(ORDER_NOT_SAVED_MESSAGE);
    }),
  );

  return (
    <>
      <NavSavedViews views={defaultViews} />
      <NavSavedViewList
        section="posts"
        shownWhenFolded={3}
        views={views}
        onMove={currentUser && hasAdminAccess(currentUser) ? move : undefined}
      />
    </>
  );
}
