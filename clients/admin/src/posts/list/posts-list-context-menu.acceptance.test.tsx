import { userEvent } from 'vitest/browser';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  fakeAdminEndpoint,
  fakeAdminStats,
  fakePosts,
  fakePostsListScreen,
  post,
  renderAdminApp,
} from '@test-utils/acceptance';
import { metaMouseDown, postsListScreen } from './posts-list.screen';

// Captured before any test stubs it, so afterEach can put it back. Normally
// undefined: `clipboard` lives on the prototype, not as an own property.
const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');

/**
 * Records what the app hands to the clipboard. Recorded rather than read
 * back: clipboard *read* permission is denied in this harness, and the value
 * passed to `writeText` is the behaviour under test.
 */
function recordClipboard(): string[] {
  const copied: string[] = [];
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: {
      writeText: (text: string) => {
        copied.push(text);
        return Promise.resolve();
      },
    },
  });
  return copied;
}

/**
 * The right-click menu. Which items it offers for a given selection is unit
 * tested in post-context-menu-items.test.ts; what these cover is the wiring —
 * that a right-click opens it at all, that it describes the selection rather
 * than the row under the cursor, and that the actions do what they say.
 */
describe('Posts list context menu', () => {
  beforeEach(() => {
    fakePostsListScreen();
    fakeAdminStats.memberCount();
    fakeAdminStats.mrr();
  });

  afterEach(() => {
    if (originalClipboard) {
      Object.defineProperty(navigator, 'clipboard', originalClipboard);
    } else {
      delete (navigator as { clipboard?: unknown }).clipboard;
    }
  });

  it.each([false, true])('opens on right-click with admin7Design %s', async (admin7Design) => {
    fakePosts([post({ title: 'A draft', status: 'draft' })]);
    await renderAdminApp('/posts?type=draft', { labs: { admin7Design } });
    await expect.element(postsListScreen.listItems().first()).toBeVisible();

    await postsListScreen.listItems().first().click({ button: 'right' });

    await expect.element(postsListScreen.contextMenu()).toBeVisible();
    await expect
      .element(postsListScreen.contextMenuItem('Duplicate'))
      .toHaveStyle({ fontSize: '13px' });
  });

  it('draws no separator above the first item', async () => {
    // One bucket only: the fakes serve the same rows to every status
    // bucket, and duplicate rows make selection counts unreadable.
    fakePosts([
      post({ title: 'Gated post', status: 'published', visibility: 'paid', featured: false }),
      post({ title: 'Also published', status: 'published', visibility: 'public', featured: false }),
    ]);
    await renderAdminApp('/posts?type=published');
    await expect.element(postsListScreen.listItems().nth(1)).toBeVisible();

    // Two rows selected, so the gift link — a single-post action — is
    // filtered out even though the published row qualifies for it.
    const rows = postsListScreen.listItems();
    metaMouseDown(rows.nth(0).element());
    metaMouseDown(rows.nth(1).element());
    // Guards the arrange step: with a broken selection the right-click
    // falls back to a transient single row, the gift link renders, and
    // the assertion below goes green without exercising the bug.
    await expect.poll(() => postsListScreen.selectedTitles()).toHaveLength(2);

    await rows.nth(0).click({ button: 'right' });
    await expect.element(postsListScreen.contextMenu()).toBeVisible();

    const menu = postsListScreen.contextMenu().element();
    expect(menu.firstElementChild?.getAttribute('role')).not.toBe('separator');
  });

  it('separates the link from post changes even without a gift link', async () => {
    fakePosts([post({ title: 'Public post', status: 'published', visibility: 'public' })]);
    await renderAdminApp('/posts?type=published');
    await expect.element(postsListScreen.listItems().first()).toBeVisible();

    await postsListScreen.listItems().first().click({ button: 'right' });
    await expect.element(postsListScreen.contextMenuItem('Unpublish')).toBeVisible();

    const unpublish = postsListScreen.contextMenuItem('Unpublish').element();
    expect(unpublish.previousElementSibling?.getAttribute('role')).toBe('separator');
  });

  it('separates Unpublish from the gift link when it is shown', async () => {
    fakePosts([post({ title: 'Gated post', status: 'published', visibility: 'paid' })]);
    await renderAdminApp('/posts?type=published');
    await expect.element(postsListScreen.listItems().first()).toBeVisible();

    await postsListScreen.listItems().first().click({ button: 'right' });
    await expect.element(postsListScreen.contextMenuItem('Share as a gift')).toBeVisible();

    const unpublish = postsListScreen.contextMenuItem('Unpublish').element();
    expect(unpublish.previousElementSibling?.getAttribute('role')).toBe('separator');
  });

  it('opens the same analytics destination as the row and keeps the link group together', async () => {
    const item = post({
      title: 'Tracked newsletter',
      status: 'published',
      visibility: 'paid',
      email: { opened_count: 5, email_count: 10, track_opens: true, track_clicks: false },
    });
    fakeAdminEndpoint('GET', /^\/settings\//, {
      settings: [
        { key: 'email_track_opens', value: true },
        { key: 'members_signup_access', value: 'all' },
      ],
    });
    fakePosts([item]);
    await renderAdminApp('/posts?type=published', { labs: { admin7Design: true } });
    const row = postsListScreen.listItems().first();
    const href = `#/posts/analytics/${item.id}`;
    await expect.element(postsListScreen.rowAction().first()).toHaveAttribute('href', href);
    await row.click({ button: 'right' });
    await expect
      .element(postsListScreen.contextMenuItem('View analytics'))
      .toHaveAttribute('href', href);
    const menu = postsListScreen.contextMenu();
    await expect(menu.getByRole('separator')).toHaveCount(2);
    expect(
      postsListScreen
        .contextMenuItem('Delete')
        .element()
        .previousElementSibling?.getAttribute('role'),
    ).toBe('separator');
    expect(
      postsListScreen
        .contextMenuItem('Share as a gift')
        .element()
        .previousElementSibling?.getAttribute('role'),
    ).toBe('menuitem');
    await userEvent.keyboard('{Escape}');
    await userEvent.keyboard('{Meta>}a{/Meta}');
    await row.click({ button: 'right' });
    await expect.element(postsListScreen.contextMenuItem('Unpublish')).toBeVisible();
    await expect(postsListScreen.contextMenuItem('View analytics')).toHaveCount(0);
  });

  it('links straight to newsletter analytics for an untracked send', async () => {
    fakePosts([
      post({
        id: 'sent-post',
        title: 'Untracked',
        status: 'sent',
        email_only: true,
        email: { email_count: 7, opened_count: 0, track_clicks: false, track_opens: false },
      }),
    ]);
    await renderAdminApp('/posts?type=sent', { labs: { admin7Design: true } });
    await postsListScreen.listItems().first().click({ button: 'right' });
    await expect
      .element(postsListScreen.contextMenuItem('View analytics'))
      .toHaveAttribute('href', '#/posts/analytics/sent-post/newsletter');
  });

  // The whole point of the transient selection: right-clicking a row nothing
  // has selected acts on that row alone.
  it('offers actions for the right-clicked row when nothing is selected', async () => {
    fakePosts([post({ title: 'A draft', status: 'draft' })]);
    await renderAdminApp('/posts?type=draft');
    await expect.element(postsListScreen.listItems().first()).toBeVisible();

    await postsListScreen.listItems().first().click({ button: 'right' });

    await expect.element(postsListScreen.contextMenuItem('Copy preview link')).toBeVisible();
    await expect(postsListScreen.contextMenuItem('View analytics')).toHaveCount(0);
    await expect.element(postsListScreen.contextMenuItem('Duplicate')).toBeVisible();
  });

  /**
   * The public permalink for a draft points at a page that does not exist
   * yet, and is the same string "Copy link to post" copies.
   */
  it('copies the preview link, not the public permalink', async () => {
    const draft = post({ title: 'A draft', status: 'draft', url: 'https://example.com/a-draft/' });
    fakePosts([draft]);
    await renderAdminApp('/posts?type=draft');
    await expect.element(postsListScreen.listItems().first()).toBeVisible();

    const copied = recordClipboard();

    await postsListScreen.listItems().first().click({ button: 'right' });
    await postsListScreen.contextMenuItem('Copy preview link').click();

    await expect.poll(() => copied).toEqual([`http://test.com/p/${draft.uuid}/`]);
    expect(copied[0]).not.toBe(draft.url);
  });

  it('copies the public permalink for a published post', async () => {
    const published = post({
      title: 'Live',
      status: 'published',
      url: 'https://example.com/live/',
    });
    fakePosts([published]);
    await renderAdminApp('/posts?type=published');
    await expect.element(postsListScreen.listItems().first()).toBeVisible();

    const copied = recordClipboard();

    await postsListScreen.listItems().first().click({ button: 'right' });
    await postsListScreen.contextMenuItem('Copy link to post').click();

    await expect.poll(() => copied).toEqual(['https://example.com/live/']);
  });

  /**
   * Duplicating always produces a draft, whatever the source was. The point
   * of the test is that the copy shows up on its own — the user shouldn't
   * have to reload to see what they just made, which is a bug we already hit
   * once on this screen when creating a page.
   *
   * The fake starts serving the copy once the copy endpoint has been called,
   * which is what the real server does.
   */
  it('duplicates a post and shows the copy straight away', async () => {
    const original = post({ title: 'Original', status: 'published' });
    const duplicate = post({ title: 'Original (Copy)', status: 'draft' });
    let duplicated = false;

    fakePosts(() => (duplicated ? [duplicate, original] : [original]));
    fakeAdminEndpoint('POST', new RegExp(`/posts/${original.id}/copy`), () => {
      duplicated = true;
      return { posts: [duplicate] };
    });
    await renderAdminApp('/posts?type=published');
    await expect.element(postsListScreen.listItems().first()).toBeVisible();

    await postsListScreen.listItems().first().click({ button: 'right' });
    await postsListScreen.contextMenuItem('Duplicate').click();

    await expect(postsListScreen.listItems()).toHaveCount(2);
    await expect.element(postsListScreen.listItems().first()).toMatchTextContent('Original (Copy)');
    // Also pins the key-to-message mapping: swapping two `notify` calls in
    // the actions hook would otherwise go unnoticed.
    await expect.element(postsListScreen.toastWithText('Post duplicated')).toBeVisible();
  });

  /**
   * A gift link shares a gated post with someone who isn't a member. The list
   * opens the modal directly; eligibility rules live in `@/shared/gift-link`.
   */
  describe('share as a gift', () => {
    const gated = post({ title: 'Members only', status: 'published', visibility: 'paid' });

    it('offers it for a gated published post', async () => {
      fakePosts([gated]);
      await renderAdminApp('/posts?type=published');
      await expect.element(postsListScreen.listItems().first()).toBeVisible();

      await postsListScreen.listItems().first().click({ button: 'right' });

      await expect.element(postsListScreen.contextMenuItem('Share as a gift')).toBeVisible();
    });

    // Nothing to gift — anyone can already read it.
    it('does not offer it for a public post', async () => {
      fakePosts([post({ title: 'Open to all', status: 'published', visibility: 'public' })]);
      await renderAdminApp('/posts?type=published');
      await expect.element(postsListScreen.listItems().first()).toBeVisible();

      await postsListScreen.listItems().first().click({ button: 'right' });

      await expect.element(postsListScreen.contextMenu()).toBeVisible();
      await expect(postsListScreen.contextMenuItem('Share as a gift')).toHaveCount(0);
    });

    it('opens the gift-link modal', async () => {
      fakePosts([gated]);
      // The modal ensures a gift link for the post as soon as it opens.
      fakeAdminEndpoint('PUT', new RegExp(`/posts/${gated.id}/gift_links`), {
        gift_links: [{ id: 'g1', url: `https://example.com/members/gift/${gated.id}` }],
      });
      await renderAdminApp('/posts?type=published');
      await expect.element(postsListScreen.listItems().first()).toBeVisible();

      await postsListScreen.listItems().first().click({ button: 'right' });
      await postsListScreen.contextMenuItem('Share as a gift').click();

      await expect.element(postsListScreen.giftLinkModal()).toBeVisible();
    });
  });

  /**
   * The menu describes the whole selection. Right-clicking a row that is
   * already part of one must not collapse it down to that row — that is how
   * every bulk action is reached.
   */
  it('keeps a multi-row selection and drops the single-post actions', async () => {
    fakePosts([
      post({ title: 'First', status: 'published' }),
      post({ title: 'Second', status: 'published' }),
    ]);
    await renderAdminApp('/posts?type=published');
    await expect.element(postsListScreen.listItems().nth(1)).toBeVisible();

    await postsListScreen
      .listItems()
      .nth(0)
      .click({ modifiers: ['Meta'] });
    await postsListScreen
      .listItems()
      .nth(1)
      .click({ modifiers: ['Meta'] });
    await postsListScreen.listItems().nth(1).click({ button: 'right' });

    await expect.element(postsListScreen.contextMenu()).toBeVisible();
    // Both rows are still selected, so the per-post actions are gone...
    await expect(postsListScreen.contextMenuItem('Copy link to post')).toHaveCount(0);
    await expect(postsListScreen.contextMenuItem('Duplicate')).toHaveCount(0);
    await expect(postsListScreen.contextMenuItem('View analytics')).toHaveCount(0);
    // ...while the ones that work on many rows remain.
    await expect.element(postsListScreen.contextMenuItem('Add a tag')).toBeVisible();
    await expect.poll(() => postsListScreen.selectedTitles().length).toBe(2);
  });

  /**
   * Every item the menu shows must do something. The menu renders whatever
   * `getPostContextMenuItems` returns and disables anything absent from
   * `IMPLEMENTED_POST_ACTIONS`, so adding an item without wiring it would
   * show up here as a disabled entry rather than as a silent no-op.
   */
  it('offers no item that does nothing', async () => {
    fakePosts([post({ title: 'A draft', status: 'draft' })]);
    await renderAdminApp('/posts?type=draft');
    await expect.element(postsListScreen.listItems().first()).toBeVisible();

    await postsListScreen.listItems().first().click({ button: 'right' });
    await expect.element(postsListScreen.contextMenu()).toBeVisible();

    const disabled = postsListScreen
      .contextMenu()
      .elements()
      .flatMap((menu) => [...menu.querySelectorAll('[role="menuitem"]')])
      .filter((item) => item.getAttribute('data-disabled') !== null)
      .map((item) => item.textContent);

    expect(disabled).toEqual([]);
  });

  /**
   * The framework's global handler surfaces API failures, so the message is
   * generic rather than action-specific — but the failure is visible, which is
   * the contract that matters. `usePostActions` also wraps the switch in a
   * try/catch, which covers the paths the framework doesn't see at all:
   * `clipboard.writeText` rejects whenever the document isn't focused.
   */
  it('reports a failed duplicate instead of failing silently', async () => {
    const original = post({ title: 'Original', status: 'published' });
    fakePosts([original]);
    fakeAdminEndpoint(
      'POST',
      new RegExp(`/posts/${original.id}/copy`),
      { errors: [{ message: 'Could not duplicate this post.' }] },
      { status: 500 },
    );
    await renderAdminApp('/posts?type=published');
    await expect.element(postsListScreen.listItems().first()).toBeVisible();

    await postsListScreen.listItems().first().click({ button: 'right' });
    await postsListScreen.contextMenuItem('Duplicate').click();

    // The framework's own error handling surfaces this, with its standard
    // wording rather than anything this screen chooses. What matters is
    // that the user is told at all...
    await expect.element(postsListScreen.toastWithText(/something went wrong/i)).toBeVisible();
    // ...and that success is not also claimed.
    await expect(postsListScreen.toastWithText(/duplicated/i)).toHaveCount(0);
  });
});
