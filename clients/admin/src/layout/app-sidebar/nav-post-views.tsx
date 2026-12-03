import { NavSavedViewList } from './nav-saved-view-list';
import { type NavSavedView, NavSavedViews } from './nav-saved-views';

interface NavPostViewsProps {
  defaultViews: NavSavedView[];
  customViews: NavSavedView[];
}

/**
 * The built-in views always show, above the fold. Fewer saved views show than under Members, so
 * that the two lists are about as long.
 */
export function NavPostViews({ defaultViews, customViews }: NavPostViewsProps) {
  return (
    <>
      <NavSavedViews views={defaultViews} />
      <NavSavedViewList section="posts" shownWhenFolded={3} views={customViews} />
    </>
  );
}
