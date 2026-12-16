import { createContext, useContext, useLayoutEffect } from 'react';
import { type AdminRouteHandle, useMatches } from '@tryghost/admin-x-framework';
import { useCurrentUser } from '@tryghost/admin-x-framework/api/current-user';
import { canAccessSettings, isEditorUser } from '@tryghost/admin-x-framework/api/users';
import { useIsMobile } from '@tryghost/shade/utils';

// Some routes only discover that they need a standalone screen after a server response.
// Keep the route mounted so the page keeps its session and its original deep link.
export const StandaloneScreenContext = createContext<
  readonly [boolean, (visible: boolean) => void]
>([false, () => {}]);

export function useStandaloneScreen() {
  const [, setStandalone] = useContext(StandaloneScreenContext);
  useLayoutEffect(() => {
    setStandalone(true);
    return () => setStandalone(false);
  }, [setStandalone]);
}

function hidesAdminSidebar(handle: unknown): handle is AdminRouteHandle {
  return (
    typeof handle === 'object' &&
    handle !== null &&
    'hideAdminSidebar' in handle &&
    handle.hideAdminSidebar === true
  );
}

function showsSettingsSidebar(handle: unknown): handle is AdminRouteHandle {
  return (
    typeof handle === 'object' &&
    handle !== null &&
    'settingsSidebar' in handle &&
    handle.settingsSidebar === true
  );
}

/** Whether the current user gets the Settings navigation (Editors only see Staff). */
export function useHasSettingsNavigation(): boolean {
  const { data: currentUser } = useCurrentUser();
  return !!currentUser && canAccessSettings(currentUser) && !isEditorUser(currentUser);
}

export function useIsSettingsSidebarRoute(): boolean {
  const matches = useMatches();
  const hasSettingsNavigation = useHasSettingsNavigation();

  return hasSettingsNavigation && matches.some((match) => showsSettingsSidebar(match.handle));
}

export function useRouteHidesAdminSidebar(): boolean {
  const matches = useMatches();
  const isMobile = useIsMobile();

  return matches.some(
    (match) => hidesAdminSidebar(match.handle) || (isMobile && showsSettingsSidebar(match.handle)),
  );
}

export function useAdminSidebarVisibility(): boolean {
  const [standalone] = useContext(StandaloneScreenContext);
  return !useRouteHidesAdminSidebar() && !standalone;
}
