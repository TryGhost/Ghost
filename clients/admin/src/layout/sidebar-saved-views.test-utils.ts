import { expect } from 'vitest';
import { userEvent, type Locator } from 'vitest/browser';
import { z } from 'zod';

import {
  currentUserResponse,
  fakeAdminEndpoint,
  renderAdminApp,
  settleAnimations,
  staffRole,
  withSavedViews,
  type RenderAdminAppOptions,
  type StaffRoleName,
  type StoredView,
} from '@test-utils/acceptance';
import { sidebarScreen } from './sidebar.screen';

export const DESIGNS: Array<{ design: string; labs: Record<string, boolean> }> = [
  { design: 'current', labs: {} },
  { design: 'Admin 7', labs: { admin7Design: true } },
];

/**
 * Resolves as soon as `ready` holds, before the browser draws it. The motion that starts with it is
 * at its first frame then, however slow the machine, and can be paused and looked at.
 */
export function beforeDrawn(ready: () => boolean): Promise<void> {
  return new Promise((resolve) => {
    const observer = new MutationObserver(() => {
      if (ready()) {
        observer.disconnect();
        resolve();
      }
    });
    observer.observe(document.body, { attributes: true, childList: true, subtree: true });
  });
}

/**
 * Resolves once the sidebar's links have kept the same elements and places for `quietMs`. Data that
 * arrives after the first draw can still redraw or move them after its transitions have finished.
 */
export async function sidebarAtRest(quietMs = 200): Promise<void> {
  const nav = sidebarScreen.shellNav().element();
  const layout = () =>
    [...nav.querySelectorAll('a')].map((link) => ({ link, top: link.getBoundingClientRect().top }));
  let last = layout();
  let since = performance.now();
  while (performance.now() - since < quietMs) {
    await new Promise((resolve) => {
      requestAnimationFrame(resolve);
    });
    const now = layout();
    const moved =
      now.length !== last.length ||
      now.some(({ link, top }, index) => link !== last[index].link || top !== last[index].top);
    if (moved) {
      last = now;
      since = performance.now();
    }
  }
}

export const memberFilter = (n: number) => `label:['group-${n}']`;

/** Member views named Group 1 to Group `count`. */
export function memberViews(count: number): StoredView[] {
  return Array.from({ length: count }, (_, index) => ({
    name: `Group ${index + 1}`,
    route: 'members',
    filter: { filter: memberFilter(index + 1) },
  }));
}

/** Post views named Topic 1 to Topic `count`. */
export function postViews(count: number): StoredView[] {
  return Array.from({ length: count }, (_, index) => ({
    name: `Topic ${index + 1}`,
    route: 'posts',
    filter: { tag: `topic-${index + 1}` },
  }));
}

const ShowAllPreferences = z.object({
  showAllPostViews: z.boolean().optional(),
  showAllMemberViews: z.boolean().optional(),
});

interface ViewsOptions extends z.infer<typeof ShowAllPreferences> {
  labs?: Record<string, boolean>;
  role?: StaffRoleName;
}

/** Saved views, for a staff user with both sections open. */
function withViews(
  views: StoredView[],
  { labs, role, ...showAll }: ViewsOptions = {},
): RenderAdminAppOptions {
  const me = currentUserResponse();
  if (role) {
    me.users[0].roles = [staffRole({ name: role })];
  }
  me.users[0].accessibility = JSON.stringify({
    whatsNew: { lastSeenDate: '2025-01-01T00:00:00.000Z' },
    navigation: {
      expanded: { posts: true, members: true },
      menu: { visible: true, mode: 'full' },
      ...showAll,
    },
  });
  return { labs, boot: { ...withSavedViews(...views).boot, browseMe: { response: me } } };
}

/**
 * Renders Admin with saved views, and waits for what its Labs flags turn on. The flags load after
 * the sidebar is first drawn, and it is drawn again with them, so an element found, or a drag
 * begun, before then is lost.
 */
export async function renderWithViews(
  route: string,
  views: StoredView[],
  options: ViewsOptions = {},
) {
  await renderAdminApp(route, withViews(views, options));
  if (options.labs?.admin7Design) {
    await expect.poll(sidebarScreen.floatingState).toBe('pinned');
  }
  if (options.labs?.automations) {
    await expect.element(sidebarScreen.navLink('Automations')).toBeVisible();
  }
}

const PreferenceWrite = z.object({
  users: z.tuple([z.object({ accessibility: z.string() })]),
});
const SavedPreferences = z.object({ navigation: ShowAllPreferences });

export function fakePreferencesApi() {
  const api = fakeAdminEndpoint('PUT', /^\/users\/\w+\//, ({ body }) => body);
  return {
    /** The open or folded choices last saved, or `undefined` before any save. */
    savedShowAll: () => {
      const body = api.requests.at(-1)?.body;
      if (body === undefined) {
        return undefined;
      }
      const [user] = PreferenceWrite.parse(body).users;
      return SavedPreferences.parse(JSON.parse(user.accessibility)).navigation;
    },
  };
}

/** The numbers of the views on show, in the order the sidebar lists them. */
export const listedViews = (prefix: 'Group' | 'Topic') =>
  sidebarScreen
    .shellNav()
    .getByRole('link', { name: new RegExp(`^${prefix} \\d+$`) })
    .elements()
    .map((link) => Number(link.textContent?.replace(`${prefix} `, '')));

export async function dragView(name: string, onto: string | Locator) {
  // Views that have just loaded are still making room for themselves.
  await settleAnimations(sidebarScreen.shellNav().element());
  await userEvent.dragAndDrop(
    sidebarScreen.navLink(name),
    typeof onto === 'string' ? sidebarScreen.navLink(onto) : onto,
    { steps: 10 },
  );
}
