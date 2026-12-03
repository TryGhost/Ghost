import { beforeEach, describe, expect, it } from 'vitest';

import { fakeAdminStats, fakePosts, fakePostsListScreen } from '@test-utils/acceptance';
import { sidebarScreen } from './sidebar.screen';
import {
  DESIGNS,
  fakePreferencesApi,
  memberViews,
  postViews,
  renderWithViews,
} from './sidebar-saved-views.test-utils';

const showButton = sidebarScreen.showViewsButton;

const DEFAULT_VIEWS = ['Drafts', 'Scheduled', 'Published'];

async function expectViews(shown: string[], hidden: string[] = []) {
  for (const name of shown) {
    await expect.element(sidebarScreen.navLink(name)).toBeVisible();
  }
  for (const name of hidden) {
    await expect.element(sidebarScreen.navLink(name)).not.toBeInTheDocument();
  }
}

const topics = (...numbers: number[]) => numbers.map((n) => `Topic ${n}`);

describe('Sidebar post views', () => {
  beforeEach(() => {
    fakePostsListScreen();
    fakePosts([]);
    fakeAdminStats.memberCount();
    fakeAdminStats.mrr();
  });

  it.each(DESIGNS)(
    'folds a long list to three below the built-in views, opens it in place and remembers the choice ($design design)',
    async ({ labs }) => {
      const preferences = fakePreferencesApi();
      await renderWithViews('/posts', postViews(5), { labs });

      await expectViews([...DEFAULT_VIEWS, ...topics(1, 2, 3)], topics(4, 5));
      await expect.element(showButton()).toHaveTextContent('Show 2 more');
      await expect.element(showButton()).toHaveAttribute('aria-expanded', 'false');

      await showButton().click();

      await expectViews([...DEFAULT_VIEWS, ...topics(1, 2, 3, 4, 5)]);
      await expect.element(showButton()).toHaveTextContent('Show less');
      await expect.element(showButton()).toHaveAttribute('aria-expanded', 'true');
      await expect.poll(preferences.savedShowAll).toMatchObject({ showAllPostViews: true });

      await showButton().click();

      await expectViews([...DEFAULT_VIEWS, ...topics(1, 2, 3)], topics(4, 5));
      await expect.poll(preferences.savedShowAll).toMatchObject({ showAllPostViews: false });
    },
  );

  it('shows the whole list to a staff user who opened it before', async () => {
    await renderWithViews('/posts', postViews(5), { showAllPostViews: true });

    await expectViews(topics(1, 2, 3, 4, 5));
    await expect.element(showButton()).toHaveTextContent('Show less');
  });

  it('does not fold a list when that would hide a single view', async () => {
    await renderWithViews('/posts', postViews(4));

    await expectViews([...DEFAULT_VIEWS, ...topics(1, 2, 3, 4)]);
    await expect(showButton()).toHaveCount(0);
  });

  it('keeps the open view in a folded list', async () => {
    await renderWithViews('/posts?tag=topic-5', postViews(6));

    await expectViews(topics(1, 2, 3, 5), topics(4, 6));
    await expect.element(sidebarScreen.navLink('Topic 5')).toHaveAttribute('aria-current', 'page');
    await expect.element(showButton()).toHaveTextContent('Show 2 more');
  });

  it('opens and remembers the post views apart from the member views', async () => {
    const preferences = fakePreferencesApi();
    await renderWithViews('/posts', [...postViews(5), ...memberViews(8)]);
    await expect(showButton()).toHaveCount(2);

    await showButton().first().click();

    await expectViews([...topics(4, 5), 'Group 5'], ['Group 6']);
    await expect.element(showButton().first()).toHaveTextContent('Show less');
    await expect.element(showButton().last()).toHaveTextContent('Show 3 more');
    await expect.poll(preferences.savedShowAll).toEqual({ showAllPostViews: true });
  });
});
