import * as sidebarSel from '@tryghost/test-data/selectors/sidebar';
import { AdminPage } from '@/admin-pages';
import { Locator, Page } from '@playwright/test';
import { whatsNewMenuItem } from '@tryghost/test-data/selectors/whats-new';

export type UserRole = 'Administrator' | 'Editor' | 'Super Editor' | 'Author' | 'Contributor';

export interface NavItem {
  name: string;
  path: RegExp;
  directUrl: string;
  roles: UserRole[];
}

/**
 * Navigation items in the sidebar with their expected paths and role visibility.
 * Used for navigation tests and force upgrade redirect validation.
 *
 * `roles` = roles whose sidebar shows the item (Owner sees everything
 * Administrator does; Contributors have no sidebar at all — they get a
 * floating user menu instead). Gating source:
 * clients/admin/src/layout/app-sidebar/{nav-main,nav-content}.tsx.
 */
export const NAV_ITEMS: NavItem[] = [
  {
    name: 'Analytics',
    path: /\/ghost\/#\/analytics\/?$/,
    directUrl: '/ghost/#/analytics',
    roles: ['Administrator'],
  },
  {
    name: 'Network',
    path: /\/ghost\/#\/(network|activitypub)\/?/,
    directUrl: '/ghost/#/activitypub',
    roles: ['Administrator'],
  },
  {
    name: 'View site',
    path: /\/ghost\/#\/site\/?$/,
    directUrl: '/ghost/#/site',
    roles: ['Administrator'],
  },
  {
    name: 'Posts',
    path: /\/ghost\/#\/posts\/?$/,
    directUrl: '/ghost/#/posts',
    roles: ['Administrator', 'Editor', 'Super Editor', 'Author'],
  },
  {
    name: 'Pages',
    path: /\/ghost\/#\/pages\/?$/,
    directUrl: '/ghost/#/pages',
    roles: ['Administrator', 'Editor', 'Super Editor', 'Author'],
  },
  {
    name: 'Tags',
    path: /\/ghost\/#\/tags\/?$/,
    directUrl: '/ghost/#/tags',
    roles: ['Administrator', 'Editor', 'Super Editor'],
  },
  {
    name: 'Members',
    path: /\/ghost\/#\/members\/?$/,
    directUrl: '/ghost/#/members',
    roles: ['Administrator', 'Super Editor'],
  },
];

/**
 * SidebarPage uses semantic, accessibility-first locators.
 * This approach tests the UI as users interact with it, not implementation details.
 *
 * Accessibility features:
 * ✓ Active nav links have aria-current="page"
 */
export class SidebarPage extends AdminPage {
  public readonly sidebar: Locator;
  public readonly places: Locator;
  public readonly adminSidebar: Locator;
  public readonly userDropdownTrigger: Locator;
  public readonly appearanceMenuItem: Locator;
  public readonly themeLightOption: Locator;
  public readonly themeSystemOption: Locator;
  public readonly themeDarkOption: Locator;
  public readonly whatsNewButton: Locator;
  public readonly userProfileLink: Locator;
  public readonly signOutLink: Locator;
  public readonly networkNotificationBadge: Locator;
  public readonly ghostProLink: Locator;
  public readonly upgradeNowLink: Locator;
  public readonly themeErrorBanner: Locator;
  public readonly themeErrorDialog: Locator;
  /**
   * The saved member views a publisher can see under Members, in the order the sidebar
   * shows them. Links that are rendered but not visible are left out, so asserting the
   * whole list also asserts that every view in it is on screen.
   */
  public readonly memberViewLinks: Locator;

  constructor(page: Page) {
    super(page);
    // The admin renders more than one navigation landmark (screens carry a
    // breadcrumb, and the Admin 7 frame's top bar lists its places), so anchor
    // on the account menu, which only the sidebar contains in every layout.
    this.sidebar = page.getByRole('navigation').filter({
      has: page.getByRole('button', { name: sidebarSel.userMenuTrigger, exact: true }),
    });
    this.places = page.getByRole('navigation', { name: sidebarSel.placesNavigation });
    // Container testid — for asserting the sidebar's absence (contributors
    // get a floating avatar menu instead of the sidebar).
    this.adminSidebar = page.getByTestId(sidebarSel.adminSidebar);
    this.userDropdownTrigger = page.getByRole('button', { name: sidebarSel.userMenuTrigger });
    this.appearanceMenuItem = page.getByRole('menuitem', { name: sidebarSel.appearanceMenuItem });
    this.themeLightOption = page.getByRole('menuitem', { name: sidebarSel.lightAppearanceOption });
    this.themeSystemOption = page.getByRole('menuitem', {
      name: sidebarSel.systemAppearanceOption,
    });
    this.themeDarkOption = page.getByRole('menuitem', { name: sidebarSel.darkAppearanceOption });
    this.whatsNewButton = page.getByRole('menuitem', { name: whatsNewMenuItem });
    this.userProfileLink = page.getByRole('menuitem', { name: sidebarSel.profileMenuItem });
    this.signOutLink = page.getByRole('menuitem', { name: sidebarSel.signOutMenuItem });

    this.networkNotificationBadge = this.sidebar.getByTestId(sidebarSel.networkNotificationBadge);
    this.ghostProLink = this.sidebar.getByRole('link', { name: sidebarSel.ghostProLink });
    this.upgradeNowLink = this.sidebar.getByRole('link', { name: sidebarSel.upgradeNowLink });
    this.themeErrorBanner = page
      .getByRole('status')
      .filter({ hasText: sidebarSel.themeErrorsBannerText });
    this.themeErrorDialog = page.getByRole('dialog', { name: sidebarSel.themeErrorsDialog });
    // The submenu has no accessible name, so it is found by the id that the
    // "Toggle member views" button points at with aria-controls.
    this.memberViewLinks = this.sidebar
      .locator(`#${sidebarSel.memberViewsMenu}`)
      .getByRole('link')
      .filter({ visible: true });
  }

  /**
   * A link in the admin's navigation. With admin7Design on, View site is a place in the
   * frame's top bar instead of a sidebar item, so both landmarks are searched.
   */
  getNavLink(name: string): Locator {
    return this.sidebar
      .or(this.places)
      .getByRole('link')
      .filter({ hasText: new RegExp(name, 'i') });
  }

  getCustomViewColorIndicator(viewName: string): Locator {
    return this.getNavLink(viewName).locator('[data-color]');
  }

  async waitForDarkMode(enabled: boolean): Promise<void> {
    const locator = enabled ? this.page.locator('html.dark') : this.page.locator('html:not(.dark)');
    await locator.waitFor();
  }
}
