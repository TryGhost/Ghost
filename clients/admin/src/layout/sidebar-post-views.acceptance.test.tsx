import { beforeEach, describe, expect, it } from 'vitest';

import {
  fakeAdminStats,
  fakePosts,
  fakePostsListScreen,
  fakeTags,
  settleTransitions,
} from '@test-utils/acceptance';
import { sidebarScreen } from './sidebar.screen';
import {
  beforeDrawn,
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

  it.each(DESIGNS)(
    'opens and closes gradually, with its rows in place ($design design)',
    async ({ labs }) => {
      fakePreferencesApi();
      await renderWithViews('/posts', postViews(6), { labs });
      await expect.element(showButton()).toHaveTextContent('Show 3 more');
      await settleTransitions();
      const button = showButton().element();
      const rest = document.getElementById(button.getAttribute('aria-controls') ?? '');
      const left = (element?: Element | null) => element?.getBoundingClientRect().left;

      for (const expanded of ['true', 'false']) {
        const toggled = beforeDrawn(() => button.getAttribute('aria-expanded') === expanded);
        const looked = toggled.then(() => {
          const motion = rest?.getAnimations({ subtree: true }) ?? [];
          const heightAt = (time: number) => {
            motion.forEach((animation) => {
              animation.pause();
              animation.currentTime = time;
            });
            return rest?.offsetHeight ?? 0;
          };
          const heights = [heightAt(0), heightAt(100)];
          const rowLeft = left(rest?.querySelector('a'));
          motion.forEach((animation) => animation.finish());
          return { heights: [...heights, rest?.offsetHeight ?? 0], rowLeft };
        });
        await showButton().click();

        const { heights, rowLeft } = await looked;
        const [closed, halfway, open] = expanded === 'true' ? heights : heights.reverse();
        expect(closed).toBe(0);
        expect(halfway).toBeGreaterThan(closed);
        expect(halfway).toBeLessThan(open);
        expect(rowLeft).toBe(left(sidebarScreen.navLink('Topic 1').element()));
      }
    },
  );

  it('brings in the show more row right after the rows above it (Admin 7 design)', async () => {
    fakeTags([]);
    await renderWithViews('/tags', postViews(12), { labs: { admin7Design: true } });
    await expect.element(sidebarScreen.navLink('Tags')).toBeVisible();
    const menu = document.getElementById('posts-submenu');
    const opened = beforeDrawn(() => menu?.inert === false);

    await sidebarScreen.navLink('Posts').click();
    const delays = await opened.then(() =>
      [...(menu?.querySelectorAll('li') ?? [])].flatMap((row) =>
        row.getAnimations().map((animation) => Number(animation.effect?.getTiming().delay)),
      ),
    );

    // Drafts, Scheduled and Published, three saved views, and the row that shows the rest.
    expect(delays).toEqual([0, 18, 36, 54, 72, 90, 108]);
  });

  it('has nothing to show more of when every view past the fold is open', async () => {
    const sameFilter = postViews(5).map((view, index) =>
      index < 3 ? view : { ...view, filter: { tag: 'shared' } },
    );
    await renderWithViews('/posts?tag=shared', sameFilter);

    await expectViews(topics(1, 2, 3, 4, 5));
    await expect(showButton()).toHaveCount(0);
  });

  it('shows the whole list to a staff user who opened it before', async () => {
    await renderWithViews('/posts', postViews(5), { showAllPostViews: true });

    await expectViews(topics(1, 2, 3, 4, 5));
    await expect.element(showButton()).toHaveTextContent('Show less');
  });

  it('never draws a list folded on its way to opening it for that staff user', async () => {
    const drawn = new Set<string>();
    const observer = new MutationObserver(() => {
      document
        .querySelectorAll('button[aria-controls]')
        .forEach((button) => drawn.add(button.textContent ?? ''));
    });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });

    await renderWithViews('/posts', [...postViews(5), ...memberViews(7)], {
      showAllPostViews: true,
      showAllMemberViews: true,
    });
    await expect(showButton()).toHaveCount(2);
    await expectViews(['Topic 5', 'Group 7']);
    observer.disconnect();

    expect([...drawn].filter((text) => text.startsWith('Show '))).toEqual(['Show less']);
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
