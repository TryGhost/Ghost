import type { AppSlot } from '@tryghost/app-contracts';

/**
 * The app's page, for a suspended app too: opening it re-checks the app's manifest, then shows
 * the app or the review of its changes, whichever the re-check finds.
 */
export function appRoute(installationId: string): string {
  return `/apps/${installationId}`;
}

/** Where a site finds apps to install: the marketplace's page, when the site has one. */
export const BROWSE_ROUTE = '/apps/browse';

/** Where Admin shows the app filling each system slot, in place of the app's own page. */
export const SLOT_ROUTES: Record<AppSlot, string> = { marketplace: BROWSE_ROUTE };

/**
 * Admin's page for approving an app the marketplace asked to install, opened in a tab of its own
 * as an OAuth sign-in would be. Admin checks the app and installs it; the marketplace only names
 * its manifest.
 */
export function authorizeRoute(manifestUrl: string): string {
  return `/apps/authorize?${new URLSearchParams({ manifest: manifestUrl })}`;
}

export function appDetailsRoute(installationId: string): string {
  return `/apps/details/${installationId}`;
}
