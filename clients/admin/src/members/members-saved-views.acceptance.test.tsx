import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';

import {
  currentUserResponse,
  fakeAdminEndpoint,
  fakeEditSettings,
  fakeMembers,
  fakePosts,
  fakePostsListScreen,
  fakeSegmentWrites,
  fakeTags,
  label,
  member,
  renderAdminApp,
  segmentFixture,
  settleRequests,
  staffRole,
  withSavedViews,
  type StoredView,
} from '@test-utils/acceptance';
import { sidebarScreen } from '@/layout/sidebar.screen';
import { postsListScreen } from '@/posts/list/posts-list.screen';
import { clearStickyPostFilters } from '@/posts/list/posts-sticky-filters';
import { membersScreen } from './members.screen';

const vip = label({ name: 'VIP' });
const vipFilter = "label:['VIP']";
const vipRoute = `/members?filter=${encodeURIComponent(vipFilter)}`;
const vips: StoredView = { name: 'VIPs', route: 'members', filter: { filter: vipFilter } };
const goldRoute = `/members?filter=${encodeURIComponent("label:['Gold']")}`;

function vipMembers() {
  return fakeMembers(({ filter }) =>
    filter
      ? [member({ name: 'Vip One', labels: [vip] })]
      : [member({ name: 'Vip One', labels: [vip] }), member({ name: 'Plain' })],
  );
}

describe('Members saved views', () => {
  it('shows no segments and no error toast when the segments list fails, and asks again on the next visit', async () => {
    vipMembers();
    fakeTags([]);
    fakeAdminEndpoint(
      'GET',
      '/segments/',
      { errors: [{ type: 'InternalServerError', message: 'Something went wrong' }] },
      { status: 500 },
    );
    await renderAdminApp(vipRoute, withSavedViews(vips));

    await expect.element(membersScreen.saveSegmentButton()).toBeVisible();
    await settleRequests();
    await expect.element(sidebarScreen.navLink('VIPs')).not.toBeInTheDocument();
    await expect(sidebarScreen.errorToast()).toHaveCount(0);

    // The server recovers, and the members screen is opened again.
    fakeAdminEndpoint('GET', '/segments/', {
      segments: [segmentFixture({ id: 'vips', name: 'VIPs', filter: vipFilter })],
    });
    await sidebarScreen.navLink('Tags').click();
    await expect.element(membersScreen.saveSegmentButton()).not.toBeInTheDocument();
    window.history.back();

    await expect.element(sidebarScreen.navLink('VIPs')).toBeVisible();
    await expect.element(membersScreen.saveSegmentButton()).toBeVisible();
  });

  it('asks for segments only for staff who are shown member views', async () => {
    fakeTags([]);
    const segmentsApi = fakeAdminEndpoint('GET', '/segments/', { segments: [] });
    const editor = currentUserResponse();
    editor.users[0].roles = [staffRole({ name: 'Editor' })];
    await renderAdminApp('/tags', { boot: { browseMe: { response: editor } } });

    await expect.element(sidebarScreen.navLink('Tags')).toBeVisible();
    await expect.element(sidebarScreen.navLink('Members')).not.toBeInTheDocument();
    await settleRequests();
    expect(segmentsApi.requests).toHaveLength(0);
  });

  it('saves a new segment once when Enter is pressed again while it saves', async () => {
    vipMembers();
    let release = () => {};
    const saveHeld = new Promise<void>((resolve) => {
      release = resolve;
    });
    const segmentsApi = fakeSegmentWrites({ respondAfter: saveHeld });
    await renderAdminApp(vipRoute);

    // The held save is released in the test body, also when an assertion fails. The harness
    // waits for requests to finish in its `afterEach`, which runs before `onTestFinished`, so
    // a save still held there would time out and then be answered after the fake server reset.
    try {
      await membersScreen.saveSegmentButton().click();
      await membersScreen.segmentNameInput().fill('VIPs');
      await userEvent.keyboard('{Enter}');
      await expect.poll(() => segmentsApi.requests).toHaveLength(1);

      await userEvent.keyboard('{Enter}');
      expect(segmentsApi.requests).toHaveLength(1);
    } finally {
      release();
    }

    await expect.element(sidebarScreen.navLink('VIPs')).toHaveAttribute('aria-current', 'page');
    await expect(membersScreen.dialog()).toHaveCount(0);
    // The page's requests are tracked from the moment it sends them, so a second save sent
    // while the first was held has arrived by the time they have all settled.
    await settleRequests();
    expect(segmentsApi.requests).toHaveLength(1);
  });

  it('stops a segment name at the longest the server accepts', async () => {
    vipMembers();
    const segmentsApi = fakeSegmentWrites();
    const longestName = 'a'.repeat(191);
    await renderAdminApp(vipRoute);

    await membersScreen.saveSegmentButton().click();
    await membersScreen.segmentNameInput().click();
    await userEvent.keyboard('a'.repeat(200));
    await expect.element(membersScreen.segmentNameInput()).toHaveValue(longestName);
    await membersScreen.segmentPopoverButton('Save').click();

    await expect(membersScreen.dialog()).toHaveCount(0);
    expect(segmentsApi.requests).toEqual([
      {
        method: 'POST',
        path: '/segments/',
        body: { segments: [{ name: longestName, filter: vipFilter }] },
      },
    ]);
  });

  it('starts the name afresh when other filters are opened while the popover is open', async () => {
    vipMembers();
    await renderAdminApp(goldRoute);
    await membersScreen.saveSegmentButton().click();
    await membersScreen.segmentNameInput().fill('Gold');

    window.location.hash = `#${vipRoute}`;

    await expect.element(membersScreen.segmentNameInput()).toHaveValue('');
  });

  it('shows a Super Editor the segments without the button that saves one', async () => {
    vipMembers();
    const superEditor = currentUserResponse();
    superEditor.users[0].roles = [staffRole({ name: 'Super Editor' })];
    const savedViews = withSavedViews(vips);
    await renderAdminApp(vipRoute, {
      boot: { ...savedViews.boot, browseMe: { response: superEditor } },
    });

    await expect.element(sidebarScreen.navLink('VIPs')).toBeVisible();
    await expect.element(membersScreen.memberRow('Vip One')).toBeVisible();
    await expect.element(membersScreen.saveSegmentButton()).not.toBeInTheDocument();
  });

  it('says so when the server refuses a save for lack of permission', async () => {
    vipMembers();
    fakeSegmentWrites();
    fakeAdminEndpoint(
      'POST',
      '/segments/',
      { errors: [{ type: 'NoPermissionError', message: 'Permission error, cannot add segment.' }] },
      { status: 403 },
    );
    await renderAdminApp(vipRoute);

    await membersScreen.saveSegment('VIPs');

    await expect
      .element(membersScreen.dialog())
      .toMatchTextContent('You do not have permission to change segments');
  });

  // Posts views are saved by rewriting the whole shared_views setting, and that setting holds the
  // member views too.
  describe('beside posts views', () => {
    beforeEach(() => {
      vipMembers();
      fakePostsListScreen();
      fakePosts([]);
    });

    afterEach(() => {
      clearStickyPostFilters();
    });

    it('keeps a segment saved earlier in the session when a posts view is saved', async () => {
      fakeSegmentWrites();
      const settingsApi = fakeEditSettings();
      await renderAdminApp(vipRoute);
      await membersScreen.saveSegment('VIPs');
      await expect.element(sidebarScreen.navLink('VIPs')).toBeVisible();

      await sidebarScreen.navLink('Posts').click();
      await postsListScreen.addFilter('Access', 'Members-only');
      await postsListScreen.saveView('Members only', 'blue');

      await expect(settingsApi).toHaveEditedSettings([
        {
          key: 'shared_views',
          // The setting holds the views of the posts list alone: a member view is a segment.
          value: JSON.stringify([
            {
              name: 'Members only',
              route: 'posts',
              color: 'blue',
              filter: { visibility: 'members' },
            },
          ]),
        },
      ]);
      await expect.element(sidebarScreen.navLink('VIPs')).toBeVisible();
    });

    it('saves a segment after a posts view, keeping both', async () => {
      fakeSegmentWrites();
      const settingsApi = fakeEditSettings();
      await renderAdminApp('/posts?visibility=members');
      await postsListScreen.saveView('Members only', 'blue');
      await expect.element(sidebarScreen.navLink('Members only')).toBeVisible();

      window.location.hash = `#${vipRoute}`;
      await expect.element(membersScreen.saveSegmentButton()).toBeVisible();
      await membersScreen.saveSegment('VIPs');
      await settleRequests();

      await expect.element(sidebarScreen.navLink('VIPs')).toHaveAttribute('aria-current', 'page');
      await expect.element(sidebarScreen.navLink('Members only')).toBeVisible();
      expect(settingsApi.requests).toHaveLength(1);
    });
  });
});
