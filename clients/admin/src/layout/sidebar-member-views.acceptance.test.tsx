import { beforeEach, describe, expect, it } from 'vitest';
import { userEvent, type Locator } from 'vitest/browser';
import { z } from 'zod';

import {
  currentUserResponse,
  fakeAdminEndpoint,
  fakeAdminStats,
  fakeMembers,
  fakePosts,
  fakePostsListScreen,
  fakeSegmentWrites,
  renderAdminApp,
  replaceSavedViewsElsewhere,
  settleTransitions,
  staffRole,
  withSavedViews,
  type RenderAdminAppOptions,
  type StaffRoleName,
  type StoredView,
} from '@test-utils/acceptance';
import { sidebarScreen } from './sidebar.screen';

function memberFilter(n: number) {
  return `label:['group-${n}']`;
}

function memberViews(count: number): StoredView[] {
  return Array.from({ length: count }, (_, index) => ({
    name: `Group ${index + 1}`,
    route: 'members',
    filter: { filter: memberFilter(index + 1) },
  }));
}

function postViews(count: number): StoredView[] {
  return Array.from({ length: count }, (_, index) => ({
    name: `Topic ${index + 1}`,
    route: 'posts',
    filter: { tag: `topic-${index + 1}` },
  }));
}

function memberViewRoute(n: number) {
  return `/members?filter=${encodeURIComponent(memberFilter(n))}`;
}

function withViews(
  views: StoredView[],
  {
    showAllMemberViews,
    labs,
    role,
  }: { showAllMemberViews?: boolean; labs?: Record<string, boolean>; role?: StaffRoleName } = {},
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
      showAllMemberViews,
    },
  });
  return { labs, boot: { ...withSavedViews(...views).boot, browseMe: { response: me } } };
}

const PreferenceWrite = z.object({
  users: z.tuple([z.object({ accessibility: z.string() })]),
});
const SavedPreferences = z.object({
  navigation: z.object({ showAllMemberViews: z.boolean().optional() }),
});

function fakePreferencesApi() {
  const api = fakeAdminEndpoint('PUT', /^\/users\/\w+\//, ({ body }) => body);
  return {
    savedShowAll: () => {
      const body = api.requests.at(-1)?.body;
      if (body === undefined) {
        return undefined;
      }
      const [user] = PreferenceWrite.parse(body).users;
      return SavedPreferences.parse(JSON.parse(user.accessibility)).navigation.showAllMemberViews;
    },
  };
}

const showButton = () => sidebarScreen.shellNav().getByRole('button', { name: /^Show / });

async function expectMemberViews(shown: number[], hidden: number[]) {
  for (const n of shown) {
    await expect.element(sidebarScreen.navLink(`Group ${n}`)).toBeVisible();
  }
  for (const n of hidden) {
    await expect.element(sidebarScreen.navLink(`Group ${n}`)).not.toBeInTheDocument();
  }
}

const SegmentOrder = z.object({ segments: z.array(z.object({ id: z.string() })) });

function fakeSegmentsApi(options?: Parameters<typeof fakeSegmentWrites>[0]) {
  const api = fakeSegmentWrites(options);
  return {
    savedOrders: () =>
      api.requests
        .filter(({ method, path }) => method === 'PUT' && path === '/segments/')
        .map(({ body }) => SegmentOrder.parse(body).segments.map(({ id }) => parseInt(id, 16))),
  };
}

const viewLinks = (prefix: string) =>
  sidebarScreen.shellNav().getByRole('link', { name: new RegExp(`^${prefix} \\d+$`) });

const listedViews = (prefix = 'Group') =>
  viewLinks(prefix)
    .elements()
    .map((link) => Number(link.textContent?.replace(`${prefix} `, '')));

async function dragView(name: string, onto: string | Locator) {
  await settleTransitions();
  await userEvent.dragAndDrop(
    sidebarScreen.navLink(name),
    typeof onto === 'string' ? sidebarScreen.navLink(onto) : onto,
    { steps: 10 },
  );
}

describe('Sidebar member views', () => {
  beforeEach(() => {
    fakeMembers([]);
    fakeAdminStats.memberCount();
    fakeAdminStats.mrr();
  });

  it.each<{ design: string; labs: Record<string, boolean> }>([
    { design: 'current', labs: {} },
    { design: 'Admin 7', labs: { admin7Design: true } },
  ])(
    'folds a long list to five, opens it in place and remembers the choice ($design design)',
    async ({ labs }) => {
      const preferences = fakePreferencesApi();
      await renderAdminApp('/members', withViews(memberViews(7), { labs }));

      await expectMemberViews([1, 2, 3, 4, 5], [6, 7]);
      await expect.element(showButton()).toHaveTextContent('Show 2 more');
      await expect.element(showButton()).toHaveAttribute('aria-expanded', 'false');

      await showButton().click();

      await expectMemberViews([1, 2, 3, 4, 5, 6, 7], []);
      await expect.element(showButton()).toHaveTextContent('Show less');
      await expect.element(showButton()).toHaveAttribute('aria-expanded', 'true');
      await expect.poll(preferences.savedShowAll).toBe(true);

      await showButton().click();

      await expectMemberViews([1, 2, 3, 4, 5], [6, 7]);
      await expect.element(showButton()).toHaveTextContent('Show 2 more');
      await expect.poll(preferences.savedShowAll).toBe(false);
    },
  );

  it('opens the list and says so when the choice cannot be saved', async () => {
    fakeAdminEndpoint(
      'PUT',
      /^\/users\/\w+\//,
      { errors: [{ type: 'InternalServerError', message: 'Something went wrong' }] },
      { status: 500 },
    );
    await renderAdminApp('/members', withViews(memberViews(7)));

    await showButton().click();

    await expectMemberViews([1, 2, 3, 4, 5, 6, 7], []);
    await expect.element(showButton()).toHaveTextContent('Show less');
    await expect
      .element(sidebarScreen.errorToast())
      .toHaveTextContent("Couldn't save your sidebar");
  });

  it('shows the whole list to a staff user who opened it before', async () => {
    await renderAdminApp('/members', withViews(memberViews(7), { showAllMemberViews: true }));

    await expectMemberViews([1, 2, 3, 4, 5, 6, 7], []);
    await expect.element(showButton()).toHaveTextContent('Show less');
  });

  it('does not fold a list when that would hide a single view', async () => {
    await renderAdminApp('/members', withViews(memberViews(6)));

    await expectMemberViews([1, 2, 3, 4, 5, 6], []);
    await expect(showButton()).toHaveCount(0);
  });

  it('keeps the open view in a folded list', async () => {
    await renderAdminApp(memberViewRoute(7), withViews(memberViews(8)));

    await expectMemberViews([1, 2, 3, 4, 5, 7], [6, 8]);
    await expect.element(sidebarScreen.navLink('Group 7')).toHaveAttribute('aria-current', 'page');
    await expect.element(showButton()).toHaveTextContent('Show 2 more');
  });

  it('keeps the row when the open view leaves a single view to hide', async () => {
    fakePreferencesApi();
    await renderAdminApp(memberViewRoute(7), withViews(memberViews(7)));

    await expectMemberViews([1, 2, 3, 4, 5, 7], [6]);
    await expect.element(showButton()).toHaveTextContent('Show 1 more');

    await showButton().click();

    await expectMemberViews([1, 2, 3, 4, 5, 6, 7], []);
    await expect.element(showButton()).toHaveTextContent('Show less');
  });

  it('never folds the posts views', async () => {
    fakePostsListScreen();
    fakePosts([]);
    await renderAdminApp('/posts', withViews([...postViews(7), ...memberViews(7)]));

    for (const name of ['Drafts', 'Scheduled', 'Published', 'Topic 1', 'Topic 6', 'Topic 7']) {
      await expect.element(sidebarScreen.navLink(name)).toBeVisible();
    }
    await expect.element(showButton()).toHaveTextContent('Show 2 more');
    await expect(showButton()).toHaveCount(1);
  });

  describe('order', () => {
    it.each<{ design: string; labs: Record<string, boolean> }>([
      { design: 'current', labs: {} },
      { design: 'Admin 7', labs: { admin7Design: true } },
    ])(
      'saves the order after a view is dragged to a new place, without opening it ($design design)',
      async ({ labs }) => {
        const segments = fakeSegmentsApi();
        await renderAdminApp('/members', withViews(memberViews(4), { labs }));
        await expect.poll(() => listedViews()).toEqual([1, 2, 3, 4]);

        await dragView('Group 3', 'Group 1');

        await expect.poll(() => segments.savedOrders()).toEqual([[3, 1, 2, 4]]);
        await expect.poll(() => listedViews()).toEqual([3, 1, 2, 4]);
        await expect
          .element(sidebarScreen.navLink('Group 3'))
          .not.toHaveAttribute('aria-current', 'page');
      },
    );

    it('opens a view from the keyboard without moving it', async () => {
      const segments = fakeSegmentsApi();
      await renderAdminApp('/members', withViews(memberViews(4)));
      await expect.poll(() => listedViews()).toEqual([1, 2, 3, 4]);

      sidebarScreen.navLink('Group 2').element().focus();
      await userEvent.keyboard('{Enter}');

      await expect
        .element(sidebarScreen.navLink('Group 2'))
        .toHaveAttribute('aria-current', 'page');
      expect(segments.savedOrders()).toEqual([]);
    });

    it('shows the last of two quick moves while both are being saved', async () => {
      let answerSaves = () => {};
      const segments = fakeSegmentsApi({
        respondAfter: new Promise<void>((resolve) => {
          answerSaves = resolve;
        }),
      });
      await renderAdminApp('/members', withViews(memberViews(3)));
      await expect.poll(() => listedViews()).toEqual([1, 2, 3]);

      await dragView('Group 3', 'Group 1');
      await expect.poll(() => listedViews()).toEqual([3, 1, 2]);
      await dragView('Group 2', 'Group 3');
      await expect.poll(() => listedViews()).toEqual([2, 3, 1]);

      answerSaves();

      await expect
        .poll(() => segments.savedOrders())
        .toEqual([
          [3, 1, 2],
          [2, 3, 1],
        ]);
      await expect.poll(() => listedViews()).toEqual([2, 3, 1]);
    });

    it('fetches the list again when the order was refused because the list had changed', async () => {
      const segments = fakeSegmentsApi();
      await renderAdminApp('/members', withViews(memberViews(3)));
      await expect.poll(() => listedViews()).toEqual([1, 2, 3]);
      replaceSavedViewsElsewhere(...memberViews(4));

      await dragView('Group 3', 'Group 1');

      await expect.poll(() => segments.savedOrders()).toEqual([[3, 1, 2]]);
      await expect
        .element(sidebarScreen.errorToast())
        .toHaveTextContent("Couldn't save the new order");
      await expect.poll(() => listedViews()).toEqual([1, 2, 3, 4]);
    });

    it('puts the list back and says so when the order cannot be saved', async () => {
      const reorderApi = fakeAdminEndpoint(
        'PUT',
        '/segments/',
        { errors: [{ type: 'InternalServerError', message: 'ER_LOCK_DEADLOCK' }] },
        { status: 500 },
      );
      await renderAdminApp('/members', withViews(memberViews(3)));
      await expect.poll(() => listedViews()).toEqual([1, 2, 3]);

      await dragView('Group 3', 'Group 1');

      await expect.poll(() => reorderApi.requests).toHaveLength(1);
      await expect
        .element(sidebarScreen.errorToast())
        .toHaveTextContent("Couldn't save the new order");
      await expect.element(sidebarScreen.errorToast()).not.toHaveTextContent('ER_LOCK_DEADLOCK');
      await expect.poll(() => listedViews()).toEqual([1, 2, 3]);
    });

    it('moves a view among the rows a folded list shows, leaving the hidden ones in order', async () => {
      const segments = fakeSegmentsApi();
      await renderAdminApp(memberViewRoute(7), withViews(memberViews(8)));
      await expectMemberViews([1, 2, 3, 4, 5, 7], [6, 8]);

      await dragView('Group 7', 'Group 2');

      await expect.poll(() => segments.savedOrders()).toEqual([[1, 7, 2, 3, 4, 5, 6, 8]]);
      await expect.poll(() => listedViews()).toEqual([1, 7, 2, 3, 4]);
      await expect.element(showButton()).toHaveTextContent('Show 3 more');
    });

    it('drops a view on the last row on show, not on one the fold hides (Admin 7 design)', async () => {
      const segments = fakeSegmentsApi();
      await renderAdminApp('/members', withViews(memberViews(8), { labs: { admin7Design: true } }));
      await expectMemberViews([1, 2, 3, 4, 5], [6, 7, 8]);

      await dragView('Group 2', showButton());

      await expect.poll(() => segments.savedOrders()).toEqual([[1, 3, 4, 5, 2, 6, 7, 8]]);
      await expect.poll(() => listedViews()).toEqual([1, 3, 4, 5, 2]);
      await expect.element(showButton()).toHaveTextContent('Show 3 more');
    });

    it('moves a view across the fold once the whole list shows', async () => {
      const segments = fakeSegmentsApi();
      await renderAdminApp('/members', withViews(memberViews(7), { showAllMemberViews: true }));
      await expect.poll(() => listedViews()).toEqual([1, 2, 3, 4, 5, 6, 7]);

      await dragView('Group 7', 'Group 4');

      await expect.poll(() => segments.savedOrders()).toEqual([[1, 2, 3, 7, 4, 5, 6]]);
      await expect.poll(() => listedViews()).toEqual([1, 2, 3, 7, 4, 5, 6]);
    });

    it('gives a Super Editor a list that cannot be dragged', async () => {
      const segments = fakeSegmentsApi();
      await renderAdminApp('/members', withViews(memberViews(3), { role: 'Super Editor' }));
      await expect.poll(() => listedViews()).toEqual([1, 2, 3]);

      await dragView('Group 3', 'Group 1');

      expect(listedViews()).toEqual([1, 2, 3]);
      expect(segments.savedOrders()).toEqual([]);
    });

    it('leaves the posts views where they are', async () => {
      fakePostsListScreen();
      fakePosts([]);
      const segments = fakeSegmentsApi();
      const settingsApi = fakeAdminEndpoint('PUT', '/settings/', ({ body }) => body);
      await renderAdminApp('/posts', withViews([...postViews(3), ...memberViews(3)]));
      await expect.poll(() => listedViews('Topic')).toEqual([1, 2, 3]);

      await dragView('Topic 3', 'Topic 1');

      expect(listedViews('Topic')).toEqual([1, 2, 3]);
      expect(segments.savedOrders()).toEqual([]);
      expect(settingsApi.requests).toEqual([]);
    });
  });
});
