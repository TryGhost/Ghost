import type { AppSlot } from '@tryghost/app-contracts';

/**
 * The app's page, for a suspended app too: opening it re-checks the app's manifest, then shows
 * the app or the review of its changes, whichever the re-check finds.
 */
export function appRoute(installationId: string): string {
  return `/apps/${installationId}`;
}

/** The marketplace's page, where a site finds apps to install. Only a site with one has it. */
export const BROWSE_ROUTE = '/apps/browse';

/** Where Admin shows the app filling each system slot, in place of the app's own page. */
export const SLOT_ROUTES: Record<AppSlot, string> = { marketplace: BROWSE_ROUTE };

/**
 * Admin's page for approving an app the marketplace asked to install, in place of the
 * marketplace, as an OAuth sign-in would be. Admin checks the app and installs it; the
 * marketplace only names its manifest. `from` is the marketplace's route the publisher was on,
 * such as the app's listing, which Deny goes back to.
 */
export function authorizeRoute(manifestUrl: string, from?: string): string {
  const params = new URLSearchParams({ manifest: manifestUrl });
  if (from) {
    params.set('from', from);
  }
  return `/apps/authorize?${params}`;
}

export function appDetailsRoute(installationId: string): string {
  return `/apps/details/${installationId}`;
}
