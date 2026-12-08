import type React from 'react';
import { NavMenuItem } from './nav-menu-item';
import { getColorHex } from './shared-views';

export interface NavSavedView {
  key: string;
  name: string;
  to: string;
  isActive: boolean;
  color?: string;
}

type NavSavedViewRowProps = Pick<React.ComponentProps<typeof NavMenuItem.SubmenuItem>, 'row'> & {
  view: NavSavedView;
};

export function NavSavedViewRow({ view, ...props }: NavSavedViewRowProps) {
  return (
    <NavMenuItem.SubmenuItem isActive={view.isActive} title={view.name} to={view.to} {...props}>
      <NavMenuItem.Label className={view.color ? 'grow' : undefined}>{view.name}</NavMenuItem.Label>
      {view.color && (
        <span
          aria-hidden="true"
          className="size-2 shrink-0 rounded-full"
          data-color={view.color}
          style={{ backgroundColor: getColorHex(view.color) }}
        />
      )}
    </NavMenuItem.SubmenuItem>
  );
}

interface NavSavedViewsProps {
  views: NavSavedView[];
}

export function NavSavedViews({ views }: NavSavedViewsProps) {
  return views.map((view) => <NavSavedViewRow key={view.key} view={view} />);
}
