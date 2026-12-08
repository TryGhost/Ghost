import { page } from 'vitest/browser';
import {
  adminSidebar,
  createPostLink,
  appearanceMenuItem,
  darkAppearanceOption,
  ghostProLink,
  helpMenuItem,
  lightAppearanceOption,
  networkNotificationBadge,
  pinSidebarButton,
  postsToggle,
  profileMenuItem,
  signOutMenuItem,
  systemAppearanceOption,
  themeErrorsBannerText,
  themeErrorsDialog,
  unpinSidebarButton,
  upgradeNowLink,
  userMenuTrigger,
} from '@tryghost/test-data/selectors/sidebar';

const appearanceOptions = {
  dark: darkAppearanceOption,
  light: lightAppearanceOption,
  system: systemAppearanceOption,
} as const;

/** Admin sidebar locators and gestures for acceptance specs; no assertions. */
export const sidebarScreen = {
  // The settings app renders its own nav, so the shell sidebar needs its own hook.
  shellNav: () => page.getByTestId(adminSidebar),
  /** The shell's content area, rendered by AdminLayout alongside the sidebar. */
  shellMain: () => page.getByRole('main').first(),
  // Scoped to the shell sidebar: in-content navigation (e.g. the tag
  // detail breadcrumb) repeats the same link names.
  navLink: (name: string) => sidebarScreen.shellNav().getByRole('link', { name, exact: true }),
  ghostProLink: () => sidebarScreen.navLink(ghostProLink),
  /** The trial upgrade banner's call to action. */
  upgradeNowLink: () => sidebarScreen.shellNav().getByRole('link', { name: upgradeNowLink }),
  /** The row that opens and folds a long list of saved views. */
  showViewsButton: () => sidebarScreen.shellNav().getByRole('button', { name: /^Show / }),
  /** A saved view's colour, from the dot beside its name; `undefined` when it has none. */
  viewColor: (name: string) =>
    sidebarScreen
      .navLink(name)
      .query()
      ?.querySelector('[data-color]')
      ?.getAttribute('data-color') ?? undefined,
  /** The admin7Design floating sidebar's state (`closed`, `open` or `pinned`); `undefined` for the docked sidebar. */
  floatingState: () =>
    sidebarScreen
      .shellNav()
      .query()
      ?.querySelector('[data-slot=floating-sidebar]')
      ?.getAttribute('data-state') ?? undefined,
  /** The floating sidebar's closed circle, named after the site. */
  floatingTrigger: (siteTitle: string) =>
    sidebarScreen.shellNav().getByRole('button', { name: siteTitle, exact: true }),
  pinButton: () => sidebarScreen.shellNav().getByRole('button', { name: pinSidebarButton }),
  unpinButton: () => sidebarScreen.shellNav().getByRole('button', { name: unpinSidebarButton }),
  postsToggle: () => page.getByRole('button', { name: postsToggle }),
  createPostLink: () => page.getByRole('link', { name: createPostLink }),
  networkBadge: () => page.getByTestId(networkNotificationBadge),
  userMenuTrigger: () => page.getByRole('button', { name: userMenuTrigger }),
  profileMenuItem: () => page.getByRole('menuitem', { name: profileMenuItem }),
  helpMenuItem: () => page.getByRole('menuitem', { name: helpMenuItem }),
  signOutMenuItem: () => page.getByRole('menuitem', { name: signOutMenuItem }),
  appearanceMenuItem: () => page.getByRole('menuitem', { name: appearanceMenuItem }),
  appearanceOption: (option: 'dark' | 'light' | 'system') =>
    page.getByRole('menuitem', { name: appearanceOptions[option] }),
  errorToast: () => page.getByRole('region', { name: /Notifications/ }).getByRole('listitem'),
  themeErrorsBanner: () => page.getByRole('status').filter({ hasText: themeErrorsBannerText }),
  themeErrorsDialog: () => page.getByRole('dialog', { name: themeErrorsDialog }),

  /** Open the user menu and select the appearance choice from its submenu. */
  async selectAppearance(option: 'dark' | 'light' | 'system'): Promise<void> {
    await sidebarScreen.userMenuTrigger().click();
    await sidebarScreen.appearanceMenuItem().click();
    await sidebarScreen.appearanceOption(option).click();
  },
};
