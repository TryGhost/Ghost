import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';

import {
  currentRoute,
  fakeAdminEndpoint,
  fakePosts,
  fakePostsListScreen,
  fakeTags,
  fakeAdminStats,
  renderAdminApp,
  settleTransitions,
  siteResponse,
  tag,
} from '@test-utils/acceptance';
import { sidebarScreen } from '@/layout/sidebar.screen';
import { tagDetailScreen } from './detail/tag-detail.screen';
import { tagsScreen } from './tags.screen';

beforeEach(() => {
  fakeAdminStats.memberCount();
  fakeAdminStats.mrr();
});

describe('Tags list', () => {
  it('lists public tags with description and posts count', async () => {
    fakeTags([
      tag({ name: 'News', slug: 'news', description: 'News description', count: { posts: 1 } }),
    ]);
    await renderAdminApp('/tags');

    const row = tagsScreen.tagRows();
    await expect.element(row).toBeVisible();
    await expect.element(row).toMatchTextContent('News');
    await expect.element(row).toMatchTextContent('News description');
    await expect.element(row).toMatchTextContent('1 post');
    await expect.element(tagsScreen.link('News')).toHaveAttribute('href', '#/tags/news');

    // The tabs are a single-select toggle group: role="radio" + aria-checked.
    await expect.element(tagsScreen.publicTab()).toHaveAttribute('aria-checked', 'true');
    await expect.element(tagsScreen.internalTab()).toHaveAttribute('aria-checked', 'false');
  });

  it.each([false, true])(
    'lists public and internal tags separately with admin7Design %s',
    async (admin7Design) => {
      fakeTags([
        tag({ name: 'Public Tag Name' }),
        tag({ name: 'Other Public Tag Name' }),
        tag({ name: '#Internal Tag Name', visibility: 'internal' }),
      ]);
      await renderAdminApp('/tags', { labs: { admin7Design } });

      await expect.element(tagsScreen.link('Public Tag Name')).toBeVisible();
      await expect(tagsScreen.tagRows()).toHaveCount(2);

      await tagsScreen.internalTab().click();
      await expect.element(tagsScreen.link('#Internal Tag Name')).toBeVisible();
      await expect(tagsScreen.tagRows()).toHaveCount(1);

      await tagsScreen.publicTab().click();
      await expect.element(tagsScreen.link('Public Tag Name')).toBeVisible();
      await expect(tagsScreen.tagRows()).toHaveCount(2);
    },
  );

  it.each([false, true])(
    'aligns tags and preserves navigation with admin7Design %s',
    async (admin7Design) => {
      const news = tag({ name: 'News', slug: 'news', count: { posts: 1 } });
      fakeTags([news]);
      fakeAdminEndpoint('GET', /^\/tags\/slug\/news\//, { tags: [news] });
      await renderAdminApp('/tags', { labs: { admin7Design } });

      const row = tagsScreen.tagRows();
      await expect.element(row).toBeVisible();
      const firstCell = row.getByRole('cell').elements()[0];
      expect(getComputedStyle(firstCell).paddingLeft).toBe(admin7Design ? '16px' : '0px');
      const slugCell = row.getByRole('cell').elements()[1].getBoundingClientRect();
      expect(
        document
          .elementFromPoint(slugCell.x + slugCell.width / 2, slugCell.y + slugCell.height / 2)
          ?.closest('a'),
      ).toBe(tagsScreen.link('News').element());
      await row.click({ position: { x: admin7Design ? 8 : -8, y: 12 } });

      await expect.poll(currentRoute).toBe('/tags/news');
    },
  );

  it.each([390, 768])('keeps compact tag rows clickable up to the edge at %spx', async (width) => {
    await page.viewport(width, 800);
    onTestFinished(() => page.viewport(1280, 800));
    const news = tag({ name: 'News', slug: 'news', count: { posts: 1 } });
    fakeTags([news]);
    fakeAdminEndpoint('GET', /^\/tags\/slug\/news\//, { tags: [news] });
    await renderAdminApp('/tags', { labs: { admin7Design: true } });

    const row = tagsScreen.tagRows();
    await expect.element(row).toBeVisible();
    const bounds = row.element().getBoundingClientRect();
    const link = tagsScreen.link('News').element();
    expect(link.getBoundingClientRect().left - bounds.left).toBeCloseTo(width < 640 ? 8 : 16);
    expect(document.elementFromPoint(bounds.left - 4, bounds.top + 12)?.closest('a')).not.toBe(
      link,
    );
    await row.click({ position: { x: 4, y: 12 } });
    await expect.poll(currentRoute).toBe('/tags/news');
  });

  it.each([390, 768, 1280, 1600])(
    'keeps descriptions inline and counts accessible at %spx',
    async (width) => {
      await page.viewport(width, 800);
      onTestFinished(() => page.viewport(1280, 800));
      const description = 'Dispatches from our contributors around the world. '.repeat(5);
      fakeTags([
        tag({ name: 'Travel', slug: 'travel', description, count: { posts: 1248 } }),
        tag({ name: 'Reading list', slug: 'reading-list', description: null, count: { posts: 0 } }),
      ]);
      await renderAdminApp('/tags', { labs: { admin7Design: true } });
      const travel = tagsScreen.tagRows().first();
      await expect.element(travel).toBeVisible();
      await expect
        .element(tagsScreen.link('1,248 posts'))
        .toHaveAttribute('href', '#/posts?tag=travel');
      await expect.element(tagsScreen.link('0 posts')).not.toBeInTheDocument();
      await expect
        .element(tagsScreen.tagRows().last().getByRole('cell').last())
        .toHaveTextContent('0 posts');
      expect(getComputedStyle(travel.getByText('Travel', { exact: true }).element()).fontSize).toBe(
        '14px',
      );
      expect(getComputedStyle(travel.getByText(description).element()).fontSize).toBe('13px');
      expect(getComputedStyle(tagsScreen.link('1,248 posts').element()).fontSize).toBe('13px');
      const name = tagsScreen.link('Travel').element().getBoundingClientRect();
      const summary = travel.getByText(description).element().getBoundingClientRect();
      expect(summary.left).toBeGreaterThan(name.right);
      expect(summary.top).toBeLessThan(name.bottom);
      const row = travel.element().getBoundingClientRect();
      const cells = travel.getByRole('cell').elements();
      expect(cells).toHaveLength(width < 640 ? 2 : 3);
      expect(cells[0].getBoundingClientRect().width).toBeGreaterThan(row.width / 2);
      expect(cells[cells.length - 1].getBoundingClientRect().right).toBeCloseTo(row.right, 0);
      const count = tagsScreen.link('1,248 posts').element().getBoundingClientRect();
      await expect(travel.getByRole('button')).toHaveCount(0);
      expect(row.right - count.right).toBeCloseTo(width < 640 ? 8 : 16, 0);
      expect(row.right).toBeLessThanOrEqual(width);
      expect(row.height).toBeCloseTo(
        tagsScreen.tagRows().last().element().getBoundingClientRect().height,
        0,
      );
    },
  );

  it.each(['light', 'dark'] as const)(
    'keeps the sticky tag headings above scrolled rows in %s mode',
    async (theme) => {
      const wasDark = document.documentElement.classList.contains('dark');
      onTestFinished(() => {
        document.documentElement.classList.toggle('dark', wasDark);
      });
      fakeTags(tag.many(40, (i) => ({ name: `Tag ${i + 1}`, count: { posts: 9 } })));
      await renderAdminApp('/tags', { labs: { admin7Design: true } });
      const table = tagsScreen.list();
      await expect.element(table).toBeVisible();
      await sidebarScreen.selectAppearance(theme);
      tagsScreen.scrollListToEnd();
      await expect.poll(() => table.element().getBoundingClientRect().top).toBeLessThan(0);
      await settleTransitions();
      const headings = table.element().querySelectorAll('thead th');
      expect(headings).toHaveLength(3);
      for (const heading of headings) {
        const { left, top, width, height } = heading.getBoundingClientRect();
        expect(top).toBeGreaterThanOrEqual(0);
        expect(getComputedStyle(heading).backgroundColor).not.toBe('rgba(0, 0, 0, 0)');
        expect(document.elementFromPoint(left + width / 2, top + height / 2)).toBe(heading);
      }
    },
  );

  it('keeps the posts count link independent from the tag action', async () => {
    fakePostsListScreen();
    fakePosts([]);
    fakeTags([tag({ name: 'News', slug: 'news', count: { posts: 1 } })]);
    await renderAdminApp('/tags', { labs: { admin7Design: true } });

    await tagsScreen.link('1 post').click();

    await expect.poll(currentRoute).toBe('/posts?tag=news');
  });

  it('keeps the original tag rows without a menu when admin7Design is off', async () => {
    fakeTags([tag({ name: 'News' })]);
    await renderAdminApp('/tags', { labs: { admin7Design: false } });
    await tagsScreen.tagRows().click({ button: 'right' });

    await expect(tagsScreen.tagRows().getByRole('button')).toHaveCount(0);
    await expect.element(tagsScreen.menuItem('Copy slug')).not.toBeInTheDocument();
  });

  it('uses the routed public URL and keeps the editor separate from the archive', async () => {
    const url = 'https://publication.example/topics/news/';
    fakeTags([tag({ name: 'News', slug: 'news', url, count: { posts: 3 } })]);
    await renderAdminApp('/tags', { labs: { admin7Design: true } });
    const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    onTestFinished(() => {
      copy.mockRestore();
      open.mockRestore();
    });

    await tagsScreen.tagRows().click({ button: 'right' });
    await expect(tagsScreen.menuItem('Open in new tab')).toHaveCount(0);
    await tagsScreen.menuItem('Copy tag link').click();
    expect(copy).toHaveBeenCalledWith(url);

    await tagsScreen.tagRows().click({ button: 'right' });
    await tagsScreen.menuItem('View on site').click();
    expect(open).toHaveBeenCalledWith(url, '_blank', 'noopener,noreferrer');

    expect(currentRoute()).toBe('/tags');
  });

  it('only offers deletion for multiple tags and restores copy actions for a single tag', async () => {
    fakeTags([
      tag({ name: 'One', slug: 'one', url: 'https://example.com/tag/one/' }),
      tag({ name: 'Two', slug: 'two', url: 'https://example.com/tag/two/' }),
    ]);
    await renderAdminApp('/tags', { labs: { admin7Design: true } });
    const rows = tagsScreen.tagRows();
    await rows.first().click({ modifiers: ['ControlOrMeta'] });
    await rows.last().click({ modifiers: ['Shift'] });
    await rows.first().click({ button: 'right' });
    await expect.element(tagsScreen.menuItem('Delete tags')).toBeVisible();
    await expect(page.getByRole('menuitem')).toHaveCount(1);
    await userEvent.keyboard('{Escape}');
    await rows.last().click({ modifiers: ['ControlOrMeta'] });
    await rows.first().click({ button: 'right' });
    await expect.element(tagsScreen.menuItem('Copy slug')).toBeVisible();
    await expect.element(tagsScreen.menuItem('Copy tag link')).toBeVisible();
    await userEvent.keyboard('{Escape}{Escape}');
    await expect.element(rows.first()).not.toHaveAttribute('data-selected');
  });

  it('confirms tag deletion once and keeps only failed tags selected', async () => {
    const first = tag({ name: 'One' });
    const second = tag({ name: 'Two' });
    const third = tag({ name: 'Keep' });
    const remove = fakeAdminEndpoint('DELETE', '/tags/' + first.id + '/', null, { status: 204 });
    const failed = fakeAdminEndpoint(
      'DELETE',
      '/tags/' + second.id + '/',
      { errors: [{ message: 'Failed' }] },
      { status: 422 },
    );
    fakeTags(() => (remove.requests.length ? [second, third] : [first, second, third]));
    await renderAdminApp('/tags', { labs: { admin7Design: true } });
    const rows = tagsScreen.tagRows();
    await rows.first().click({ modifiers: ['ControlOrMeta'] });
    await rows.nth(1).click({ modifiers: ['Shift'] });
    await rows.first().click({ button: 'right' });
    await tagsScreen.menuItem('Delete tags').click();
    const modal = page.getByRole('alertdialog', { name: 'Delete 2 tags?' });
    await expect.element(modal).toBeVisible();
    expect(remove.requests).toHaveLength(0);
    await modal.getByRole('button', { name: 'Delete' }).click();
    await expect.element(modal).not.toBeInTheDocument();
    expect(remove.requests).toHaveLength(1);
    expect(failed.requests).toHaveLength(1);
    await expect(rows).toHaveCount(2);
    await expect.element(rows.first()).toHaveAttribute('data-selected', 'true');
    await expect.element(rows.last()).not.toHaveAttribute('data-selected');
  });

  it('omits archive actions for unroutable tags and skips empty post lists', async () => {
    fakeTags([
      tag({
        name: 'News',
        url: new URL('404/', String(siteResponse().site.url)).href,
        count: { posts: 0 },
      }),
    ]);
    await renderAdminApp('/tags', { labs: { admin7Design: true } });
    await tagsScreen.tagRows().click({ button: 'right' });
    await expect.element(tagsScreen.menuItem('Copy slug')).toBeVisible();
    await expect.element(tagsScreen.menuItem('View posts in Admin')).not.toBeInTheDocument();
    await expect.element(tagsScreen.menuItem('View on site')).not.toBeInTheDocument();
    await expect.element(tagsScreen.menuItem('Copy tag link')).not.toBeInTheDocument();
  });

  it('opens posts for an internal tag and only copies its slug', async () => {
    fakePostsListScreen();
    fakePosts([]);
    const news = tag({
      name: '#News',
      slug: 'hash-news',
      visibility: 'internal',
      url: 'https://publication.example/tag/hash-news/',
      count: { posts: 1 },
    });
    fakeTags([news]);
    fakeAdminEndpoint('GET', /^\/tags\/\?.*slug/, { tags: [news] });
    await renderAdminApp('/tags?type=internal', { labs: { admin7Design: true } });
    const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    onTestFinished(() => {
      copy.mockRestore();
    });

    await tagsScreen.tagRows().click({ button: 'right' });
    await expect.element(tagsScreen.menuItem('Copy slug')).toBeVisible();
    await expect.element(tagsScreen.menuItem('View on site')).not.toBeInTheDocument();
    await expect.element(tagsScreen.menuItem('Copy tag link')).not.toBeInTheDocument();
    await tagsScreen.menuItem('Copy slug').click();
    expect(copy).toHaveBeenCalledWith('hash-news');

    await tagsScreen.tagRows().click({ button: 'right' });
    await tagsScreen.menuItem('View posts in Admin').click();
    await expect.poll(currentRoute).toBe('/posts?tag=hash-news');
  });

  it('returns focus to the tag link on cancelling a deletion', async () => {
    fakeTags([
      tag({ name: 'News', url: new URL('tag/404/', String(siteResponse().site.url)).href }),
    ]);
    await renderAdminApp('/tags', { labs: { admin7Design: true } });
    await tagsScreen.tagRows().click({ button: 'right' });
    await expect.element(tagsScreen.menuItem('View on site')).toBeVisible();
    await tagsScreen.menuItem('Delete tag').click();
    await expect.element(tagDetailScreen.deleteModal()).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await expect.element(tagsScreen.link('News')).toHaveFocus();
  });

  it('confirms deletion of just the selected tag and stays on the internal tab', async () => {
    const first = tag({ name: '#Keep', visibility: 'internal' });
    const second = tag({ name: '#Remove', visibility: 'internal', count: { posts: 3 } });
    const deletion = fakeAdminEndpoint('DELETE', new RegExp(`^/tags/${second.id}/`), null, {
      status: 204,
    });
    fakeTags(() => (deletion.requests.length ? [first] : [first, second]));
    await renderAdminApp('/tags?type=internal', { labs: { admin7Design: true } });

    await tagsScreen.tagRows().last().click({ button: 'right' });
    await tagsScreen.menuItem('Delete tag').click();
    await expect.element(tagDetailScreen.deleteModal()).toMatchTextContent('#Remove');
    await expect.element(tagDetailScreen.deletePostsCount()).toHaveTextContent('3 posts');
    expect(deletion.requests).toHaveLength(0);

    await tagDetailScreen.confirmDeleteButton().click();
    await expect.element(tagDetailScreen.deleteModal()).not.toBeInTheDocument();
    await expect.element(tagsScreen.link('#Remove')).not.toBeInTheDocument();
    await expect.element(tagsScreen.link('#Keep')).toBeVisible();
    expect(deletion.requests).toHaveLength(1);
    expect(currentRoute()).toBe('/tags?type=internal');
  });

  it('shows the empty state with a call to action when there are no tags', async () => {
    fakeTags([]);
    await renderAdminApp('/tags');

    await expect.element(tagsScreen.emptyStateHeading()).toBeVisible();
    await expect.element(tagsScreen.createNewTagLink()).toBeVisible();
    await expect.element(tagsScreen.createNewTagLink()).toHaveAttribute('href', '#/tags/new');
  });

  it('navigates to the new tag editor from the header button', async () => {
    fakeTags([]);
    await renderAdminApp('/tags');

    await expect.element(tagsScreen.newTagLink()).toHaveAttribute('href', '#/tags/new');
    await tagsScreen.newTagLink().click();

    // /tags/new opens the tag detail screen in create mode.
    await expect.poll(currentRoute).toBe('/tags/new');
  });

  it.each([false, true])(
    'fetches the next page when scrolling with admin7Design %s',
    async (admin7Design) => {
      // 120 tags: the browse page size is 100, so the tail needs a second fetch.
      // Default tag names can repeat; the strict link locators need unique names.
      const tagsApi = fakeTags(tag.many(120, (i) => ({ name: `Tag ${i + 1}` })));
      await renderAdminApp('/tags', { labs: { admin7Design } });

      await expect.element(tagsScreen.link('Tag 1')).toBeVisible();
      expect(tagsApi.lastRequest?.page).toBe(1);

      tagsScreen.scrollListToEnd();

      await expect.poll(() => tagsApi.lastRequest?.page).toBe(2);
      await expect.element(tagsScreen.link('Tag 120')).toBeVisible();
      // Virtualized: only a window of rows is in the DOM at once.
      await expect.poll(() => tagsScreen.tagRows().elements().length).toBeLessThan(120);
    },
  );
});
