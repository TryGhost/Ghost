import { beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';

import {
  currentUserResponse,
  fakeAdminEndpoint,
  fakeAdminStats,
  fakeMembers,
  fakePosts,
  fakePostsListScreen,
  renderAdminApp,
  withSavedViews,
  type RenderAdminAppOptions,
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
  }: { showAllMemberViews?: boolean; labs?: Record<string, boolean> } = {},
): RenderAdminAppOptions {
  const me = currentUserResponse();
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
});
