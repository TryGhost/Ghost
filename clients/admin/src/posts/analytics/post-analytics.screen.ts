import { page } from 'vitest/browser';
import * as sel from '@tryghost/test-data/selectors/post-analytics';

/** Post analytics screen locators for acceptance specs; no assertions. */
export const postAnalyticsScreen = {
  postTitle: (title: string) => page.getByRole('heading', { level: 1 }).getByText(title),

  // Header tabs (PageMenu renders buttons)
  overviewTab: () => page.getByRole('button', { name: sel.overviewTab, exact: true }),
  webTrafficTab: () => page.getByRole('button', { name: sel.webTrafficTab }),
  newsletterTab: () => page.getByRole('button', { name: sel.newsletterTab, exact: true }),
  growthTab: () => page.getByRole('button', { name: sel.growthTab, exact: true }),

  // Header actions
  moreActionsButton: () => page.getByRole('button', { name: 'More post actions' }),
  editPostMenuItem: () => page.getByRole('menuitem', { name: 'Edit post' }),
  deletePostMenuItem: () => page.getByRole('menuitem', { name: 'Delete post' }),
  confirmDeleteButton: () =>
    page.getByRole('alertdialog').getByRole('button', { name: 'Delete', exact: true }),

  // Overview
  webPerformanceCard: () => page.getByTestId(sel.webPerformance),
  webPerformanceViewMoreButton: () =>
    page.getByTestId(sel.webPerformance).getByRole('button', { name: 'View more' }),
  uniqueVisitors: () => page.getByTestId(sel.uniqueVisitors),
  growthCard: () => page.getByTestId(sel.growth),
  emailSendingStatusLine: () => page.getByTestId(sel.emailSendingStatusLine),
  growthViewMoreButton: () =>
    page.getByTestId(sel.growth).getByRole('button', { name: 'View more' }),
  giftLinkCardVisitors: () => page.getByTestId(sel.giftLinkCardVisitors),
  giftLinkShareButton: () =>
    page.getByTestId(sel.giftLinkCard).getByRole('button', { name: 'Share' }),
  giftLinkVisitorsBadge: () => page.getByTestId(sel.giftLinkViews),

  // Web — the post view's row testids carry the lowercased country code and
  // the source with non-alphanumerics dashed ("google.com" → "google-com").
  locationsCard: () => page.getByTestId(sel.locationsCard),
  locationRow: (countryCode: string) =>
    page.getByTestId(`${sel.locationRowPrefix}${countryCode.toLowerCase()}`),
  topSourcesCard: () => page.getByTestId(sel.topSourcesCard),
  sourceRow: (source: string) =>
    page.getByTestId(`${sel.sourceRowPrefix}${source.toLowerCase().replace(/[^a-z0-9]/g, '-')}`),
  filterContainer: () => page.getByTestId(sel.statsFilterContainer),
  filterButton: () =>
    page.getByTestId(sel.statsFilterContainer).getByRole('button', { name: /Filter|Add filter/ }),
  filterOption: (name: string) => page.getByRole('option', { name, exact: true }),

  // Growth — every KPI in the members card carries its own "View members"
  // button; the free-members KPI renders first.
  membersCard: () => page.getByTestId(sel.membersCard),
  freeMembersViewMembersButton: () =>
    page
      .getByTestId(sel.membersCard)
      .getByRole('button', { name: /View members/ })
      .first(),
};
