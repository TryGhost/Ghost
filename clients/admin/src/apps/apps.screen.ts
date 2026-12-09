import { page } from 'vitest/browser';
import * as sel from '@tryghost/test-data/selectors/apps';

const button = (name: string) => page.getByRole('button', { name, exact: true });

/** Apps screen locators for acceptance specs; no assertions. */
export const appsScreen = {
  rows: () => page.getByTestId(sel.appsListRow),
  row: (name: string) => page.getByTestId(sel.appsListRow).filter({ hasText: name }),
  emptyState: () => page.getByText(sel.emptyStateText),
  browsePage: () => page.getByTestId(sel.appsBrowsePage),
  browseEmptyState: () => page.getByText(sel.browseEmptyStateText),
  browseAppsLink: () => page.getByRole('link', { name: sel.browseAppsLink, exact: true }),
  browseBreadcrumb: () =>
    page.getByTestId(sel.appsBrowsePage).getByRole('link', { name: sel.appsBreadcrumbLink }),

  installDialog: () => page.getByTestId(sel.appInstallDialog),
  notAllowedDialog: () => page.getByTestId(sel.appInstallNotAllowedDialog),
  developmentBadge: () =>
    page.getByTestId(sel.appInstallDialog).getByTestId(sel.appDevelopmentBadge),
  unverifiedDeveloperBadge: () => page.getByTestId(sel.appUnverifiedDeveloperBadge),
  accessIndicator: () => page.getByTestId(sel.accessIndicator),
  accessItems: () => page.getByTestId(sel.accessItem),
  noAccess: () => page.getByTestId(sel.appNoAccess),
  // An update's new scopes, marked where the review lists them, and what it no longer requires.
  newAccess: () => page.getByTestId(sel.accessNew),
  removedAccess: () => page.getByTestId(sel.appAccessRemoved),
  capabilities: () => page.getByTestId(sel.appCapability),
  dataAccessedBy: () => page.getByTestId(sel.appDataAccessedBy),
  notice: () => page.getByTestId(sel.appInstallNotice),
  problems: () => page.getByTestId(sel.appInstallProblems),
  unreachable: () => page.getByTestId(sel.appInstallUnreachable),
  unconfirmed: () => page.getByTestId(sel.appInstallUnconfirmed),
  changes: () => page.getByTestId(sel.appManifestChange),

  sidebarLink: () =>
    page.getByTestId('admin-sidebar').getByRole('link', { name: 'Apps', exact: true }),
  sidebarApps: () => page.getByTestId(sel.navApps),
  sidebarAppItems: () => page.getByTestId(sel.navApps).getByTestId(sel.navApp),
  sidebarBrowse: () =>
    page.getByTestId(sel.navApps).getByRole('link', { name: sel.sidebarBrowseLink, exact: true }),
  sidebarApp: (name: string) =>
    page.getByTestId(sel.navApps).getByRole('link', { name, exact: true }),
  sidebarNeedsApproval: () => page.getByTestId(sel.navApps).getByTestId(sel.navAppNeedsApproval),
  pinToggle: (label: string) => page.getByTestId(sel.navApps).getByRole('button', { name: label }),
  eyebrow: (name: string) => page.getByTestId('admin-sidebar').getByText(name, { exact: true }),
  rowActions: (name: string) => page.getByRole('button', { name: `More actions for ${name}` }),
  menuItem: (name: string) => page.getByRole('menuitem', { name }),
  detailsMenuItem: () => page.getByRole('menuitem', { name: sel.detailsMenuItem }),
  details: () => page.getByTestId(sel.appDetails),
  detailsActions: () => button(sel.detailsActionsButton),
  detailsTitle: () => page.getByTestId('app-details-title'),
  appPage: () => page.getByTestId(sel.appPage),
  frame: () => page.getByTestId(sel.appFrame),
  footer: () => page.getByTestId(sel.appFooter),
  content: () => page.getByTestId(sel.appContent),
  footerDevelopmentBadge: () =>
    page.getByTestId(sel.appFooter).getByTestId(sel.appDevelopmentBadge),
  overlayFrame: () => page.getByTestId(sel.appOverlayFrame),
  overlayTint: () => page.getByTestId(sel.appOverlayTint),
  notResponding: () => page.getByTestId(sel.appNotResponding),
  unavailable: () => page.getByTestId(sel.appUnavailable),
  notInstalled: () => page.getByTestId(sel.appNotInstalled),
  notFramed: () => page.getByTestId(sel.appNotFramed),
  needsApproval: () => page.getByTestId(sel.appNeedsApproval),
  historyEntries: () => page.getByTestId(sel.appHistoryEntry),
  /** Opens a history entry to show what it changed in the app's access. */
  openHistoryEntry: (index: number) =>
    page.getByTestId(sel.appHistoryEntry).nth(index).getByRole('button').click(),
  uninstallDialog: () => page.getByTestId(sel.appUninstallDialog),
  integrationKeyNote: () => page.getByTestId(sel.appUninstallIntegrationKeyNote),

  installButton: () => button(sel.installButton),
  approveChangesButton: () => button(sel.approveChangesButton),
  tryAgainButton: () => button(sel.tryAgainButton),
  okButton: () => button(sel.okButton),
  cancelButton: () => button(sel.cancelButton),
  uninstallButton: () => button(sel.uninstallButton),
  reviewChangesLink: () => page.getByRole('link', { name: sel.reviewChangesLink, exact: true }),
  // The same words as the link, as a button where there is nothing to link to yet.
  reviewChangesButton: () => button(sel.reviewChangesLink),
  openLink: () => page.getByRole('link', { name: sel.openLink, exact: true }),
  // The same words as the link, as a button in a dialog.
  openButton: () => button(sel.openLink),
};
