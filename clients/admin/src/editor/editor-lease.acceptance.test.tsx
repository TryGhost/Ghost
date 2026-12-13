import * as Sentry from '@sentry/react';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { buildLexical, buildLexicalParagraph } from '@tryghost/test-data';
import { type ConfigResponseType, configDataType } from '@tryghost/admin-x-framework/api/config';
import {
  closeSentry,
  currentUserResponse,
  envelopeItems,
  fakeAdminEndpoint,
  fakeSentryIngest,
  sentryBoot,
  sentryEvents,
  settleRequests,
  fakeEditorChrome,
  fakeNewsletters,
  fakeTags,
  fakeTiers,
  fakeUsers,
  post,
  postRevision,
  renderAdminApp,
  staffUser,
  tag,
} from '@test-utils/acceptance';
import {
  editorLeaseAvatar,
  editorLeaseCard,
  editorLeaseOutdated,
  editorLeaseReloadConfirm,
  settingsTagsList,
} from '@tryghost/test-data/selectors/editor';
import { deferred } from '@/utils/deferred';
import { editorScreen } from './editor.screen';
import { publishScreen } from './publish/publish.screen';

const POST_ID = 'a'.repeat(24);
const OTHER_USER = 'b'.repeat(24);
const LEASE_ON = { labs: { editorPresencePolling: true, editorLeaseV2: true } };
const LOADED_AT = '2026-01-01T00:00:00.000Z';
const SAVED_LATER_AT = '2026-01-01T00:05:00.000Z';

type Asked = 'hold' | 'take' | 'watch' | undefined;
type LeaseRequest = { presence: [{ lease?: Asked }] };
type Active = { userId: string; resourceId: string; resourceType: 'post'; ts: number };

/**
 * The server's side of the lease. Nobody holds the post until a tab asks to;
 * `other` is someone else holding it, which a test sets and clears.
 */
function fakeLease(active: () => Active[] = () => [], beforeAnswer?: (asked: Asked) => void) {
  const me = currentUserResponse().users[0].id as string;
  const state: { other: string | null; mine: boolean; missing: boolean } = {
    other: null,
    mine: false,
    missing: false,
  };
  const polls = fakeAdminEndpoint('POST', '/presence/', ({ body }) => {
    // A server whose polling flag is off.
    if (state.missing) {
      return new Response(JSON.stringify({ errors: [{ type: 'NotFoundError', message: 'no' }] }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    const asked = (body as LeaseRequest).presence[0].lease;
    beforeAnswer?.(asked);
    if (asked === 'take' || (asked === 'hold' && state.other === null)) {
      state.other = null;
      state.mine = true;
    } else if (asked === 'watch') {
      state.mine = false;
    }
    const held = state.other ? { userId: state.other, mine: false } : null;
    const lease = state.mine ? { userId: me, mine: true } : held;
    return { presence: [{ active: active(), lease, serverTime: Date.now() }] };
  });
  return { state, polls, me };
}

/** A published post, which is never saved in the background, as the server holds it now. */
function fakePublishedPost(
  current: () => { title: string; updated_at: string } = () => ({
    title: 'Published example',
    updated_at: LOADED_AT,
  }),
  revisions: ReturnType<typeof postRevision>[] = [],
) {
  fakeEditorChrome();
  fakeAdminEndpoint('POST', '/presence/leave/', () => new Response(null, { status: 204 }));
  const published = post({
    id: POST_ID,
    status: 'published',
    published_at: LOADED_AT,
    post_revisions: revisions,
  });
  return fakeAdminEndpoint('GET', new RegExp(`^/posts/${POST_ID}/\\?`), () => ({
    posts: [{ ...published, ...current() }],
  }));
}

const alex = () =>
  fakeUsers([staffUser({ id: OTHER_USER, name: 'Alex Smith', profile_image: null })]);

/** The poll otherwise due ten seconds on; a tab coming back into view asks at once. */
const pollNow = () => document.dispatchEvent(new Event('visibilitychange'));

// Captured before any test stubs it, so afterEach can put it back.
const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');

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

const avatar = () => page.getByTestId(editorLeaseAvatar);
const card = () => page.getByTestId(editorLeaseCard);
const takeoverDialog = () =>
  page.getByRole('alertdialog', { name: /^(Take over editing|Edit in this tab)\?$/ });
async function confirmTakeover(action = 'Take over') {
  await expect.element(takeoverDialog()).toBeVisible();
  await takeoverDialog().getByRole('button', { name: action, exact: true }).click();
}
/** The title is a plain field that follows the same lock as the body. */
const canvasLocked = () => (editorScreen.titleInput().element() as HTMLTextAreaElement).readOnly;
const asked = (requests: { body: unknown }[]) =>
  requests.map((request) => (request.body as LeaseRequest).presence[0].lease);

async function open(options: object = LEASE_ON) {
  const app = await renderAdminApp(`/editor/post/${POST_ID}`, options);
  await expect.element(editorScreen.titleInput()).toHaveValue('Published example');
  return app;
}

/** Labs as a config refetch delivers them to a tab that is already open. */
function changeLabs(app: Awaited<ReturnType<typeof open>>, labs: Record<string, boolean>) {
  app.queryClient.setQueriesData<ConfigResponseType>({ queryKey: [configDataType] }, (current) =>
    current
      ? { config: { ...current.config, labs: { ...current.config.labs, ...labs } } }
      : current,
  );
}

describe('Post editor lease', () => {
  afterEach(() => {
    if (originalClipboard) {
      Object.defineProperty(navigator, 'clipboard', originalClipboard);
    } else {
      Reflect.deleteProperty(navigator, 'clipboard');
    }
  });

  it('opens for editing without taking the post from anyone', async () => {
    fakePublishedPost();
    const { polls } = fakeLease();
    await open();
    await expect.poll(() => asked(polls.requests)).toContain('watch');
    await expect.poll(canvasLocked).toBe(false);
    expect(asked(polls.requests)).not.toContain('hold');
    await expect.element(avatar()).not.toBeInTheDocument();
    await expect.element(editorScreen.updateButton()).toBeInTheDocument();
  });

  it('takes the post with the first edit, not with the next poll', async () => {
    fakePublishedPost();
    const { polls, state } = fakeLease();
    await open();
    await expect.poll(canvasLocked).toBe(false);

    await editorScreen.titleInput().fill('My first edit');

    await expect.poll(() => asked(polls.requests)).toContain('hold');
    expect(state.mine).toBe(true);
    expect(canvasLocked()).toBe(false);
    await expect.element(editorScreen.titleInput()).toHaveValue('My first edit');
  });

  it('takes the post with a settings edit and keeps it once that edit is saved', async () => {
    fakePublishedPost();
    const saves = fakeAdminEndpoint('PUT', new RegExp(`^/posts/${POST_ID}/\\?`), ({ body }) => ({
      posts: [{ ...(body as { posts: object[] }).posts[0], updated_at: SAVED_LATER_AT }],
    }));
    const { polls, state } = fakeLease();
    await open();
    await expect.poll(canvasLocked).toBe(false);
    await editorScreen.settingsToggle().click();

    await editorScreen.settingsFeatured().click();

    await expect.poll(() => asked(polls.requests)).toContain('hold');
    expect(state.mine).toBe(true);
    await expect.poll(() => saves.requests.length).toBe(1);
    await settleRequests();

    const before = polls.requests.length;
    pollNow();
    await expect.poll(() => polls.requests.length).toBeGreaterThan(before);
    expect(new Set(asked(polls.requests.slice(before)))).toEqual(new Set(['hold']));
    expect(state.mine).toBe(true);
    await expect.element(editorScreen.settingsFeatured()).toBeEnabled();
  });

  describe('while someone else is editing', () => {
    it('closes the tag list and disables tag editing when another tab takes over', async () => {
      fakePublishedPost();
      alex();
      fakeTags([tag({ name: 'News' })]);
      const saves = fakeAdminEndpoint(
        'PUT',
        new RegExp(`^/posts/${POST_ID}/\\?`),
        ({ body }) => body,
      );
      const { state } = fakeLease();
      await open();
      await expect.poll(canvasLocked).toBe(false);
      await editorScreen.settingsToggle().click();
      await editorScreen.settingsTagsInput().click();
      await expect.element(editorScreen.settingsTagOption('News')).toBeVisible();

      state.other = OTHER_USER;
      pollNow();

      await expect.poll(canvasLocked).toBe(true);
      await expect.element(page.getByTestId(settingsTagsList)).not.toBeInTheDocument();
      await expect.element(editorScreen.settingsTagsInput()).toHaveAttribute('disabled');
      expect(saves.requests).toHaveLength(0);
    });

    it('disables document settings and offers a takeover above them, then enables them', async () => {
      fakePublishedPost();
      alex();
      fakeLease().state.other = OTHER_USER;
      await open();
      await editorScreen.settingsToggle().click();

      const sidebar = editorScreen.settingsSidebar();
      await expect.element(sidebar.getByText('Post settings are locked')).not.toBeInTheDocument();
      await expect.element(sidebar.getByText('Alex Smith is editing this post.')).toBeVisible();
      await expect
        .element(
          sidebar.getByText(
            'Taking over will stop Alex from editing, and they may lose unsaved content.',
          ),
        )
        .not.toBeInTheDocument();
      await expect.element(editorScreen.settingsSlug()).toBeDisabled();
      await expect.element(editorScreen.settingsFeatured()).toBeDisabled();
      const fields = sidebar
        .element()
        .querySelectorAll('fieldset input, fieldset textarea, fieldset button');
      expect(fields.length).toBeGreaterThan(0);
      expect(Array.from(fields).every((field) => field.matches(':disabled'))).toBe(true);

      await sidebar.getByRole('button', { name: 'Take over' }).click();
      await expect
        .element(takeoverDialog())
        .toMatchTextContent(
          'Taking over will stop Alex from editing, and they may lose unsaved content.',
        );
      await confirmTakeover();
      await expect.element(sidebar.getByText('Taking over this post…')).toBeVisible();
      await expect.element(editorScreen.settingsSlug(), { timeout: 8_000 }).toBeEnabled();
      await expect
        .element(sidebar.getByText('Alex Smith is editing this post.'))
        .not.toBeInTheDocument();
    });

    it('keeps history, editor font, shortcuts and help usable while document settings are locked', async () => {
      fakeAdminEndpoint('PUT', /^\/users\/\w+\//, ({ body }) => body);
      fakePublishedPost(undefined, [
        postRevision({
          id: 'older',
          lexical: buildLexicalParagraph('Earlier words'),
          created_at: '2025-12-01T00:00:00.000Z',
        }),
        postRevision({
          id: 'newest',
          lexical: buildLexicalParagraph('Current words'),
          created_at: LOADED_AT,
        }),
      ]);
      alex();
      const { state, me } = fakeLease();
      state.other = OTHER_USER;
      await open();
      await editorScreen.settingsToggle().click();

      await editorScreen.fontToggle().click();
      await editorScreen.fontOption('Sans').click();
      await expect.element(editorScreen.fontOption('Sans')).toBeChecked();
      await expect.element(editorScreen.settingsEditorHelp()).toBeVisible();
      expect(editorScreen.settingsEditorHelp().element().closest('[inert]')).toBeNull();

      await editorScreen.settingsSubviewRow('Keyboard shortcuts').click();
      await expect.element(editorScreen.settingsSubviewPane()).toBeVisible();
      await editorScreen.settingsSubviewBack('Close keyboard shortcuts panel').click();

      await editorScreen.settingsPostHistory().click();
      await expect.element(editorScreen.postHistoryModal()).toBeVisible();
      await editorScreen.postHistoryRevision(1).select().click();
      await expect.element(editorScreen.postHistoryRevision(1).restore()).toBeDisabled();

      state.other = null;
      pollNow();
      await expect.element(editorScreen.postHistoryRevision(1).restore()).toBeEnabled();
      await editorScreen.postHistoryRevision(1).restore().click();
      await expect.element(editorScreen.restoreConfirm()).toBeVisible();

      state.other = me;
      pollNow();
      await expect.element(editorScreen.restoreConfirm()).not.toBeInTheDocument();
      await expect.element(editorScreen.postHistoryModal()).toBeVisible();
      await expect.element(editorScreen.postHistoryRevision(1).restore()).toBeDisabled();
    });

    it('returns from document settings to the usable footer when the lease is lost', async () => {
      fakePublishedPost();
      const { state, me } = fakeLease();
      await open();
      await expect.poll(canvasLocked).toBe(false);
      await editorScreen.settingsToggle().click();
      await editorScreen.settingsSubviewRow('Meta data').click();
      await expect.element(editorScreen.settingsSubviewPane()).toBeVisible();

      state.other = me;
      pollNow();

      await expect.element(editorScreen.settingsSubviewPane()).not.toBeInTheDocument();
      const sidebar = editorScreen.settingsSidebar();
      await expect
        .element(sidebar.getByText('This post is being edited in another of your tabs.'))
        .toBeVisible();
      await expect.element(sidebar.getByRole('button', { name: 'Edit here' })).toBeEnabled();
      await expect.element(editorScreen.settingsSlug()).toBeDisabled();
      await editorScreen.settingsSubviewRow('Keyboard shortcuts').click();
      await expect.element(editorScreen.settingsSubviewPane()).toBeVisible();
    });

    it('opens read-only, with a pill of a lock and their avatar', async () => {
      fakePublishedPost();
      alex();
      fakeLease().state.other = OTHER_USER;
      await open();

      await expect.element(avatar()).toHaveAccessibleName('Alex Smith is editing this post');
      expect(canvasLocked()).toBe(true);
      await expect.element(editorScreen.body()).toHaveAttribute('contenteditable', 'false');
      await expect.element(editorScreen.updateButton()).toBeDisabled();
      // Quiet until asked.
      await expect.element(card()).not.toBeInTheDocument();

      await avatar().click();
      await expect.element(card()).toMatchTextContent('Alex Smith is editing this post.');
      await expect
        .element(card())
        .not.toMatchTextContent(
          'Taking over will stop Alex from editing, and they may lose unsaved content.',
        );
    });

    it('lets a keyboard user open the avatar card and reach takeover', async () => {
      fakePublishedPost();
      alex();
      fakeLease().state.other = OTHER_USER;
      await open();
      await expect.element(avatar()).toBeVisible();
      avatar().element().focus();

      await userEvent.keyboard('{Enter}');

      const takeOver = card().getByRole('button', { name: 'Take over', exact: true });
      await expect.element(takeOver).toHaveFocus();
      await userEvent.keyboard('{Escape}');
      await expect.element(card()).not.toBeInTheDocument();
      await expect.element(avatar()).toHaveFocus();
      await userEvent.keyboard('{Enter}');
      await expect.element(takeOver).toHaveFocus();
      await userEvent.keyboard('{Enter}');
      await expect.element(takeoverDialog()).toBeVisible();
    });

    it('keeps focus at the pointer destination when a keyboard-opened card is dismissed', async () => {
      fakePublishedPost();
      alex();
      fakeLease().state.other = OTHER_USER;
      await open();
      await expect.element(avatar()).toBeVisible();
      avatar().element().focus();
      await userEvent.keyboard('{Enter}');
      await expect.element(card().getByRole('button', { name: 'Take over' })).toHaveFocus();

      await editorScreen.titleInput().click();

      await expect.element(card()).not.toBeInTheDocument();
      await expect.element(editorScreen.titleInput()).toHaveFocus();
    });

    it('keeps writing focus when the avatar card opens on hover', async () => {
      fakePublishedPost();
      alex();
      fakeLease().state.other = OTHER_USER;
      await open();
      editorScreen.titleInput().element().focus();

      await userEvent.hover(avatar());

      await expect.element(card()).toBeVisible();
      await expect.element(editorScreen.titleInput()).toHaveFocus();
    });

    it('opens the avatar card from a tap, not from the touch passing over it', async () => {
      fakePublishedPost();
      alex();
      fakeLease().state.other = OTHER_USER;
      await open();
      await expect.element(avatar()).toBeVisible();
      const target = avatar().element();
      for (const type of ['pointerover', 'pointerdown', 'pointerup', 'pointerout']) {
        target.dispatchEvent(
          new PointerEvent(type, { bubbles: true, pointerType: 'touch', isPrimary: true }),
        );
      }
      await new Promise((resolve) => {
        setTimeout(resolve, 50);
      });
      expect(card().query()).toBeNull();

      await avatar().click();
      await new Promise((resolve) => {
        setTimeout(resolve, 300);
      });
      await card().getByRole('button', { name: 'Take over', exact: true }).click();
      await expect.element(takeoverDialog()).toBeVisible();
    });

    it('keeps the avatar card the mouse just left open when a touch lands on it', async () => {
      fakePublishedPost();
      alex();
      fakeLease().state.other = OTHER_USER;
      await open();
      await expect.element(avatar()).toBeVisible();
      const pointer = (target: Element, type: string, pointerType: string) =>
        target.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            pointerType,
            isPrimary: true,
            relatedTarget: type === 'pointerout' ? document.body : null,
          }),
        );

      pointer(avatar().element(), 'pointerover', 'mouse');
      await expect.element(card()).toBeVisible();
      pointer(avatar().element(), 'pointerout', 'mouse');
      pointer(card().element(), 'pointerover', 'touch');
      await new Promise((resolve) => {
        setTimeout(resolve, 300);
      });

      await expect.element(card()).toBeVisible();
    });

    it('says why when the writer types', async () => {
      fakePublishedPost();
      alex();
      fakeLease().state.other = OTHER_USER;
      await open();
      await expect.element(avatar()).toBeVisible();

      await userEvent.keyboard('x');

      await expect.element(card()).toMatchTextContent('Alex Smith is editing this post.');
      await expect.element(editorScreen.titleInput()).toHaveValue('Published example');
    });

    it('takes over from the card, reads the latest copy and then opens', async () => {
      const reads = fakePublishedPost();
      alex();
      const { polls, state } = fakeLease();
      state.other = OTHER_USER;
      await open();
      const readsBefore = reads.requests.length;

      await avatar().click();
      await card().getByRole('button', { name: 'Take over' }).click();
      await expect
        .element(takeoverDialog())
        .toMatchTextContent(
          'Taking over will stop Alex from editing, and they may lose unsaved content.',
        );
      expect(asked(polls.requests)).not.toContain('take');
      await takeoverDialog().getByRole('button', { name: 'Cancel', exact: true }).click();
      await expect.element(takeoverDialog()).not.toBeInTheDocument();
      expect(canvasLocked()).toBe(true);
      expect(asked(polls.requests)).not.toContain('take');

      await avatar().click();
      await card().getByRole('button', { name: 'Take over' }).click();
      await confirmTakeover();
      await expect.element(avatar()).toHaveAccessibleName('Taking over this post');
      expect(asked(polls.requests)).toContain('take');
      expect(canvasLocked()).toBe(true);

      await expect.element(avatar(), { timeout: 8_000 }).not.toBeInTheDocument();
      await expect.poll(canvasLocked).toBe(false);
      expect(reads.requests.length).toBeGreaterThan(readsBefore);
      await expect
        .element(card().getByRole('status'))
        .toMatchTextContent('You’re now editing this post.');
      // Reloading the editor can return focus to its new writing surface.
      editorScreen.titleInput().element().focus();
      await expect.element(editorScreen.titleInput()).toHaveFocus();
      editorScreen.body().element().focus();
      await expect.element(editorScreen.body()).toHaveFocus();
      // Outside-focus dismissal is deferred; check after that event has been handled.
      await new Promise((resolve) => {
        setTimeout(resolve, 200);
      });
      await expect
        .element(card().getByRole('status'))
        .toMatchTextContent('You’re now editing this post.');
      await expect.element(card()).not.toBeInTheDocument();
      const editing = page.getByRole('button', { name: 'You are editing this post', exact: true });
      await userEvent.hover(editing);
      await expect
        .element(page.getByRole('tooltip'))
        .toMatchTextContent('You are editing this post.');
    });

    it('shows success while the previous editor remains present', async () => {
      fakePublishedPost();
      alex();
      const { state } = fakeLease(() => [
        { userId: OTHER_USER, resourceId: POST_ID, resourceType: 'post', ts: Date.now() },
      ]);
      state.other = OTHER_USER;
      await open();
      await avatar().click();
      await card().getByRole('button', { name: 'Take over' }).click();
      await confirmTakeover();

      await expect
        .element(card(), { timeout: 14_000 })
        .toMatchTextContent('You’re now editing this post.');
      await expect.element(card()).toBeVisible();
      await expect
        .element(page.getByRole('button', { name: 'You are editing this post', exact: true }))
        .toBeVisible();
    }, 20_000);

    it('reads the latest copy and opens by itself once they have gone', async () => {
      let current = { title: 'Published example', updated_at: LOADED_AT };
      fakePublishedPost(() => current);
      alex();
      const { polls, state } = fakeLease();
      state.other = OTHER_USER;
      await open();
      await expect.element(avatar()).toBeVisible();

      current = { title: 'Saved by Alex', updated_at: SAVED_LATER_AT };
      state.other = null;
      pollNow();

      await expect.element(editorScreen.titleInput()).toHaveValue('Saved by Alex');
      await expect.element(avatar()).not.toBeInTheDocument();
      await expect.poll(canvasLocked).toBe(false);
      // Free to edit is not the same as editing: the tab still only watches.
      expect(asked(polls.requests)).not.toContain('hold');
    });

    it('keeps the reader’s place in the document as it reads the latest copy and its caption', async () => {
      const lexical = buildLexical(...Array.from({ length: 12 }, () => 'header'));
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="600"><rect width="100%" height="100%" fill="purple"/></svg>`;
      const image = { feature_image: `data:image/svg+xml,${encodeURIComponent(svg)}` };
      let current = {
        title: 'Published example',
        updated_at: LOADED_AT,
        lexical,
        ...image,
        feature_image_caption: 'The caption as loaded',
      };
      fakePublishedPost(() => current);
      alex();
      const { state } = fakeLease();
      state.other = OTHER_USER;
      await open();
      await expect.element(avatar()).toBeVisible();
      const pane = editorScreen.scrollPane();
      await expect.poll(() => pane.scrollHeight - pane.clientHeight).toBeGreaterThan(1200);
      pane.scrollTo({ top: 1200 });
      await expect.poll(() => pane.scrollTop).toBe(1200);

      current = {
        title: 'Saved by Alex',
        updated_at: SAVED_LATER_AT,
        lexical,
        ...image,
        feature_image_caption: 'Alex’s caption',
      };
      state.other = null;
      pollNow();

      await expect.element(editorScreen.titleInput()).toHaveValue('Saved by Alex');
      await expect.poll(canvasLocked).toBe(false);
      await expect.element(editorScreen.featureImageCaption()).toMatchTextContent('Alex’s caption');
      expect(editorScreen.scrollPane().scrollTop).toBe(1200);
    });

    it('dismisses a takeover confirmation if the other editor leaves before confirming', async () => {
      fakePublishedPost();
      alex();
      const { state, polls } = fakeLease();
      state.other = OTHER_USER;
      await open();
      await avatar().click();
      await card().getByRole('button', { name: 'Take over' }).click();
      await expect.element(takeoverDialog()).toBeVisible();

      state.other = null;
      pollNow();

      await expect.element(takeoverDialog()).not.toBeInTheDocument();
      await expect.poll(canvasLocked).toBe(false);
      expect(asked(polls.requests)).not.toContain('take');
    });

    it('dismisses takeover confirmation when another person becomes the editor', async () => {
      fakePublishedPost();
      alex();
      const { state, polls, me } = fakeLease();
      state.other = OTHER_USER;
      await open();
      await avatar().click();
      await card().getByRole('button', { name: 'Take over' }).click();
      await expect.element(takeoverDialog()).toBeVisible();

      // A poll can replace the holder directly, without a free lease in between.
      state.other = me;
      pollNow();

      await expect
        .element(avatar())
        .toHaveAttribute('aria-label', 'This post is being edited in another of your tabs');
      await expect.element(takeoverDialog()).not.toBeInTheDocument();
      expect(canvasLocked()).toBe(true);
      expect(asked(polls.requests)).not.toContain('take');
    });

    it('shows them once, in the lease pill, and everyone else in the avatar row', async () => {
      const reader = 'd'.repeat(24);
      fakePublishedPost();
      fakeUsers([
        staffUser({ id: OTHER_USER, name: 'Alex Smith', profile_image: null }),
        staffUser({ id: reader, name: 'Robin Reader', profile_image: null }),
      ]);
      const present = (userId: string): Active => ({
        userId,
        resourceId: POST_ID,
        resourceType: 'post',
        ts: Date.now(),
      });
      fakeLease(() => [present(OTHER_USER), present(reader)]).state.other = OTHER_USER;
      await open({ labs: { ...LEASE_ON.labs, editorPresence: true } });

      await expect.element(avatar()).toHaveAccessibleName('Alex Smith is editing this post');
      const others = page.getByTestId('presence-avatars');
      await expect.element(others.getByLabelText('Robin Reader has this post open')).toBeVisible();
      await expect.element(others.getByLabelText(/Alex Smith/)).not.toBeInTheDocument();
    });
  });

  it('closes a flow that was open when the post locked, so nothing is written from it', async () => {
    fakePublishedPost();
    alex();
    fakeTiers([]);
    fakeNewsletters([]);
    fakeAdminEndpoint('GET', /^\/members\/\?.*order=id/, {
      members: [],
      meta: { pagination: { page: 1, limit: 1, pages: 1, total: 20, next: null, prev: null } },
    });
    const saves = fakeAdminEndpoint('PUT', new RegExp(`^/posts/${POST_ID}/\\?`), () => ({
      posts: [post({ id: POST_ID, status: 'draft' })],
    }));
    const { state } = fakeLease();
    await open();
    await editorScreen.unpublishButton().click();
    await expect.element(publishScreen.updateFlow()).toBeVisible();

    state.other = OTHER_USER;
    pollNow();
    await expect.poll(canvasLocked).toBe(true);
    await expect.element(publishScreen.updateFlow()).not.toBeInTheDocument();
    expect(saves.requests).toHaveLength(0);

    // And it stays closed once the post opens again.
    state.other = null;
    pollNow();
    await expect.poll(canvasLocked).toBe(false);
    await expect.element(publishScreen.updateFlow()).not.toBeInTheDocument();
  });

  it('closes a delete confirmation that was open when the post locked', async () => {
    fakePublishedPost();
    alex();
    const { state } = fakeLease();
    await open();
    await editorScreen.settingsToggle().click();
    await editorScreen.settingsDelete().click();
    await expect.element(editorScreen.settingsDeleteDialog()).toBeVisible();

    state.other = OTHER_USER;
    pollNow();
    await expect.poll(canvasLocked).toBe(true);
    await expect.element(editorScreen.settingsDeleteDialog()).not.toBeInTheDocument();
  });

  it('stands the writer’s own avatar in for their other tab', async () => {
    fakePublishedPost();
    const { state, me } = fakeLease();
    state.other = me;
    await open();

    await expect
      .element(avatar())
      .toHaveAccessibleName('This post is being edited in another of your tabs');
    await avatar().click();
    await expect.element(card().getByRole('button', { name: 'Edit here' })).toBeVisible();
  });

  it('opens moments after taking over from the writer’s own other tab, once that tab says it knows', async () => {
    fakePublishedPost();
    const { state, me } = fakeLease();
    state.other = me;
    await open();
    // The other tab, as this one hears it: told of the takeover, it answers that it knows.
    const otherTab = new BroadcastChannel('ghost-editor-lease');
    onTestFinished(() => otherTab.close());
    const told: string[] = [];
    otherTab.onmessage = ({
      data,
    }: MessageEvent<{ type: string; lease: string; from: string }>) => {
      told.push(data.type);
      otherTab.postMessage({ type: 'heard', lease: data.lease, from: 'other-tab', to: data.from });
    };

    await avatar().click();
    await card().getByRole('button', { name: 'Edit here' }).click();
    await confirmTakeover('Edit here');
    await expect.poll(() => told).toEqual(['taken']);
    // Without the other tab's word this waits twelve seconds, since the server never lists it.
    await expect.poll(canvasLocked, { timeout: 7_000 }).toBe(false);
    await expect
      .element(card().getByRole('status'))
      .toMatchTextContent('You’re now editing this post.');
  });

  it('puts back what was typed, and locks, when someone else began a moment earlier', async () => {
    fakePublishedPost();
    alex();
    const { state } = fakeLease();
    await open();
    await expect.poll(canvasLocked).toBe(false);

    // They took it since this tab last asked, which it has yet to learn.
    state.other = OTHER_USER;
    await editorScreen.titleInput().fill('Typed a moment too late');

    await expect.element(editorScreen.titleInput()).toHaveValue('Published example');
    await expect.poll(canvasLocked).toBe(true);
    // Said without being asked, since the writer saw their words go.
    await expect.element(card()).toMatchTextContent('Alex Smith is editing this post.');
    await expect.element(card()).toMatchTextContent('so what you typed was not kept');
  });

  it('keeps the first edit, and offers a reload, when the post had moved on unseen', async () => {
    let current = { title: 'Published example', updated_at: LOADED_AT };
    fakePublishedPost(() => current);
    const { polls, state } = fakeLease();
    await open();
    await expect.poll(canvasLocked).toBe(false);

    // Saved by someone who came and went between two polls.
    current = { title: 'Saved by Alex', updated_at: SAVED_LATER_AT };
    await editorScreen.titleInput().fill('Typed on the old copy');

    const notice = page.getByTestId(editorLeaseOutdated);
    await expect
      .element(notice)
      .toMatchTextContent(
        'Someone saved a newer version of this post. Your unsaved changes are from an older one.',
      );
    await expect.element(editorScreen.titleInput()).toHaveValue('Typed on the old copy');
    expect(canvasLocked()).toBe(true);
    // It cannot edit its own copy, so it keeps nobody else waiting.
    await expect.poll(() => asked(polls.requests).at(-1)).toBe('watch');
    expect(state.mine).toBe(false);

    await notice.getByRole('button', { name: 'Reload' }).click();
    await page
      .getByTestId(editorLeaseReloadConfirm)
      .getByRole('button', { name: 'Discard and reload' })
      .click();

    await expect.element(editorScreen.titleInput()).toHaveValue('Saved by Alex');
    await expect.poll(canvasLocked).toBe(false);
  });

  it('sends no save from a draft found behind as the first edit takes the post', async () => {
    fakeEditorChrome();
    fakeAdminEndpoint('POST', '/presence/leave/', () => new Response(null, { status: 204 }));
    const read = new RegExp(`^/posts/${POST_ID}/\\?`);
    const draft = post({
      id: POST_ID,
      status: 'draft',
      published_at: null,
      title: 'Published example',
      updated_at: LOADED_AT,
    });
    let current = draft;
    fakeAdminEndpoint('GET', read, () => ({ posts: [current] }));
    const saves = fakeAdminEndpoint(
      'PUT',
      read,
      {
        errors: [
          {
            type: 'UpdateCollisionError',
            code: 'UPDATE_COLLISION',
            message: 'Saving failed! Someone else is editing this post.',
          },
        ],
      },
      { status: 409 },
    );
    fakeLease();
    await open({ ...LEASE_ON, autosaveDebounceMs: 1_000 });
    await expect.poll(canvasLocked).toBe(false);

    current = { ...draft, title: 'Saved by Alex', updated_at: SAVED_LATER_AT };
    await editorScreen.titleInput().fill('Typed on the old copy');
    const notice = page.getByTestId(editorLeaseOutdated);
    await expect.element(notice).toBeVisible();

    // Past the debounce the edit armed.
    await new Promise((resolve) => {
      setTimeout(resolve, 1_500);
    });
    await settleRequests();
    expect(saves.requests).toHaveLength(0);
    expect(editorScreen.conflictBanner().query()).toBeNull();
    await expect.element(notice).toBeVisible();
    await expect.element(editorScreen.titleInput()).toHaveValue('Typed on the old copy');

    // Nor on the way out: the writer decides what becomes of the typing.
    await editorScreen.backLink('post').click();
    await expect.element(editorScreen.leaveDialog()).toBeVisible();
    expect(saves.requests).toHaveLength(0);
  });

  it('checks its copy when a hold that lapsed while the laptop slept comes back', async () => {
    // The poller reads the clock it started with, so the clock is moved from the start.
    vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    let current = { title: 'Published example', updated_at: LOADED_AT };
    const reads = fakePublishedPost(() => current);
    const { polls, state } = fakeLease();
    await open();
    await expect.poll(canvasLocked).toBe(false);
    const loaded = reads.requests.length;
    await editorScreen.titleInput().fill('Typed before the laptop slept');
    await expect.poll(() => state.mine).toBe(true);
    // The claim's own check finds the copy current.
    await expect.poll(() => reads.requests.length).toBeGreaterThan(loaded);
    await settleRequests();
    expect(page.getByTestId(editorLeaseOutdated).query()).toBeNull();

    // Asleep past the lease window: someone took the free post, saved it and left.
    current = { title: 'Saved by Alex', updated_at: SAVED_LATER_AT };
    vi.setSystemTime(Date.now() + 200_000);
    const sent = polls.requests.length;
    pollNow();
    await expect.poll(() => polls.requests.length).toBeGreaterThan(sent);

    await expect.element(page.getByTestId(editorLeaseOutdated)).toBeVisible();
    await expect.element(editorScreen.titleInput()).toHaveValue('Typed before the laptop slept');
    expect(canvasLocked()).toBe(true);
  });

  it('stays outdated and only watches while someone else holds the post, and after they leave', async () => {
    let current = { title: 'Published example', updated_at: LOADED_AT };
    fakePublishedPost(() => current);
    alex();
    const { polls, state } = fakeLease();
    /** Two polls: the second is sent only once the answer to the first has been handled. */
    const answered = async () => {
      for (let i = 0; i < 2; i += 1) {
        const sent = polls.requests.length;
        pollNow();
        await expect.poll(() => polls.requests.length).toBeGreaterThan(sent);
      }
    };
    await open();
    await expect.poll(canvasLocked).toBe(false);
    current = { title: 'Saved by Alex', updated_at: SAVED_LATER_AT };
    await editorScreen.titleInput().fill('Typed on the old copy');
    const notice = page.getByTestId(editorLeaseOutdated);
    await expect.element(notice).toBeVisible();
    await expect.poll(() => asked(polls.requests).at(-1)).toBe('watch');

    // Alex takes the lease this tab let go, moments after its typing began.
    state.other = OTHER_USER;
    await answered();
    await expect.element(notice).toBeVisible();
    await expect.element(editorScreen.titleInput()).toHaveValue('Typed on the old copy');
    await expect.element(card()).not.toBeInTheDocument();
    expect(asked(polls.requests).at(-1)).toBe('watch');

    state.other = null;
    await answered();
    await expect.element(notice).toBeVisible();
    expect(asked(polls.requests).at(-1)).toBe('watch');
    expect(state.mine).toBe(false);
    expect(canvasLocked()).toBe(true);
  });

  describe('with unsaved work when the lease is taken', () => {
    /** Edits the title, which takes the lease, then loses it to Alex. */
    async function loseLeaseWithUnsavedTitle(
      current: () => { title: string; updated_at: string } = () => ({
        title: 'Published example',
        updated_at: LOADED_AT,
      }),
    ) {
      const reads = fakePublishedPost(current);
      alex();
      const { polls, state } = fakeLease();
      await open();
      await expect.poll(canvasLocked).toBe(false);
      await editorScreen.titleInput().fill('My unsaved title');
      await expect.poll(() => state.mine).toBe(true);

      state.mine = false;
      state.other = OTHER_USER;
      pollNow();
      // Said without being asked.
      await expect.element(card()).toMatchTextContent('Alex Smith took over editing this post.');
      await expect.element(card()).toMatchTextContent('Your unsaved changes are still here.');
      return { reads, polls, state };
    }

    it('keeps it in the tab and offers a copy', async () => {
      const copied = recordClipboard();
      await loseLeaseWithUnsavedTitle();

      expect(canvasLocked()).toBe(true);
      await expect.element(editorScreen.titleInput()).toHaveValue('My unsaved title');
      await card().getByRole('button', { name: 'Copy content' }).click();
      await expect.poll(() => copied.join('')).toContain('My unsaved title');
    });

    it('shows the normal editing status when the takeover notice is dismissed and reopened', async () => {
      await loseLeaseWithUnsavedTitle();
      await editorScreen.titleInput().click();
      await expect.element(card()).not.toBeInTheDocument();

      await userEvent.hover(avatar());

      await expect.element(card()).toMatchTextContent('Alex Smith is editing this post.');
      await expect
        .element(card())
        .not.toMatchTextContent('Alex Smith took over editing this post.');
      await expect.element(card()).toMatchTextContent('Your unsaved changes are still here.');
      await expect.element(card().getByRole('button', { name: 'Copy content' })).toBeVisible();
    });

    it('opens as it is on taking the lease back when nothing was saved meanwhile', async () => {
      await loseLeaseWithUnsavedTitle();

      await card().getByRole('button', { name: 'Take over' }).click();
      await confirmTakeover();

      await expect.element(avatar(), { timeout: 8_000 }).not.toBeInTheDocument();
      await expect.poll(canvasLocked).toBe(false);
      await expect.element(editorScreen.titleInput()).toHaveValue('My unsaved title');
    });

    it('stays read-only over a version saved meanwhile until the writer reloads', async () => {
      let current = { title: 'Published example', updated_at: LOADED_AT };
      const { reads, polls, state } = await loseLeaseWithUnsavedTitle(() => current);
      current = { title: 'Saved by Alex', updated_at: SAVED_LATER_AT };

      await card().getByRole('button', { name: 'Take over' }).click();
      await confirmTakeover();

      const notice = page.getByTestId(editorLeaseOutdated);
      await expect
        .element(notice, { timeout: 8_000 })
        .toMatchTextContent(
          'Someone saved a newer version of this post. Your unsaved changes are from an older one.',
        );
      expect(canvasLocked()).toBe(true);
      await expect.element(editorScreen.titleInput()).toHaveValue('My unsaved title');
      await expect.element(editorScreen.updateButton()).toBeDisabled();
      // Taken over on purpose, so it keeps the lease while the writer decides.
      let sent = polls.requests.length;
      pollNow();
      await expect.poll(() => polls.requests.length).toBeGreaterThan(sent);
      expect(asked(polls.requests).at(-1)).toBe('hold');
      expect(state.mine).toBe(true);

      // Once Alex takes it back, it only watches: nothing of its own to save.
      state.mine = false;
      state.other = OTHER_USER;
      for (let i = 0; i < 2; i += 1) {
        sent = polls.requests.length;
        pollNow();
        await expect.poll(() => polls.requests.length).toBeGreaterThan(sent);
      }
      state.other = null;
      for (let i = 0; i < 2; i += 1) {
        sent = polls.requests.length;
        pollNow();
        await expect.poll(() => polls.requests.length).toBeGreaterThan(sent);
      }
      expect(asked(polls.requests).at(-1)).toBe('watch');
      expect(state.mine).toBe(false);
      await expect.element(notice).toBeVisible();
      await expect
        .element(page.getByText('You’re now editing this post.', { exact: true }))
        .not.toBeInTheDocument();

      const readsBefore = reads.requests.length;
      await notice.getByRole('button', { name: 'Reload' }).click();
      // Nothing is read until the writer has agreed to lose the unsaved work.
      await expect.element(page.getByTestId(editorLeaseReloadConfirm)).toBeVisible();
      expect(reads.requests.length).toBe(readsBefore);
      await page
        .getByTestId(editorLeaseReloadConfirm)
        .getByRole('button', { name: 'Discard and reload' })
        .click();

      await expect.element(editorScreen.titleInput()).toHaveValue('Saved by Alex');
      await expect.element(notice).not.toBeInTheDocument();
      await expect.poll(canvasLocked).toBe(false);
    });
  });

  it('asks about no lease and locks nothing while the flag is off', async () => {
    fakePublishedPost();
    alex();
    const { polls, state } = fakeLease();
    state.other = OTHER_USER;
    await open({ labs: { editorPresencePolling: true } });
    await expect.poll(() => polls.requests.length).toBeGreaterThan(0);
    expect(asked(polls.requests)).toEqual(polls.requests.map(() => undefined));
    expect(canvasLocked()).toBe(false);
    await expect.element(avatar()).not.toBeInTheDocument();
  });

  it('stays editable while a post it has just created waits for its first answer', async () => {
    const createdId = 'c'.repeat(24);
    fakeEditorChrome();
    fakeAdminEndpoint('POST', '/presence/leave/', () => new Response(null, { status: 204 }));
    fakeAdminEndpoint('GET', /^\/slugs\/post\//, { slugs: [{ slug: 'untitled' }] });
    let created = post({ id: createdId, status: 'draft', published_at: null, tags: [] });
    const save = ({ body }: { body: unknown }) => {
      created = { ...created, ...(body as { posts: Partial<typeof created>[] }).posts[0] };
      return { posts: [created] };
    };
    fakeAdminEndpoint('POST', /^\/posts\/\?/, save);
    fakeAdminEndpoint('PUT', new RegExp(`^/posts/${createdId}/\\?`), save);
    fakeAdminEndpoint('GET', new RegExp(`^/posts/${createdId}/\\?`), () => ({ posts: [created] }));
    let answer!: () => void;
    const answered = new Promise<{ presence: object[] }>((resolve) => {
      answer = () => resolve({ presence: [{ active: [], lease: null, serverTime: Date.now() }] });
    });
    const polls = fakeAdminEndpoint('POST', '/presence/', () => answered);

    await renderAdminApp('/editor/post', LEASE_ON);
    await expect.element(editorScreen.body()).toBeVisible();
    await editorScreen.body().fill('First words');

    await expect.poll(() => polls.requests.length).toBeGreaterThan(0);
    expect(canvasLocked()).toBe(false);
    await userEvent.type(editorScreen.body(), ' and more');
    await expect.element(editorScreen.body()).toMatchTextContent('First words and more');
    answer();
  });

  it('ignores the retired editorLease flag', async () => {
    fakePublishedPost();
    alex();
    const { polls, state } = fakeLease();
    state.other = OTHER_USER;
    await open({ labs: { editorPresencePolling: true, editorLease: true } });

    await editorScreen.titleInput().fill('Typed under the retired flag');
    const sent = polls.requests.length;
    pollNow();

    await expect.poll(() => polls.requests.length).toBeGreaterThan(sent);
    expect(asked(polls.requests)).toEqual(polls.requests.map(() => undefined));
    expect(canvasLocked()).toBe(false);
    await expect.element(avatar()).not.toBeInTheDocument();
    await expect.element(editorScreen.titleInput()).toHaveValue('Typed under the retired flag');
  });

  it('reads the lease flag once per editor open', async () => {
    fakePublishedPost();
    alex();
    const { polls, state } = fakeLease();
    state.other = OTHER_USER;
    const app = await open({ labs: { editorPresencePolling: true } });

    changeLabs(app, { editorLeaseV2: true });
    await editorScreen.titleInput().fill('Typed after the flag arrived');
    const sent = polls.requests.length;
    pollNow();

    await expect.poll(() => polls.requests.length).toBeGreaterThan(sent);
    expect(asked(polls.requests)).toEqual(polls.requests.map(() => undefined));
    expect(canvasLocked()).toBe(false);
    await expect.element(editorScreen.titleInput()).toHaveValue('Typed after the flag arrived');
  });

  it('takes a changed lease flag up the next time the post is opened', async () => {
    fakePublishedPost();
    alex();
    const { polls, state } = fakeLease();
    state.other = OTHER_USER;
    const app = await open({ labs: { editorPresencePolling: true } });
    changeLabs(app, { editorLeaseV2: true });

    window.location.hash = '#/restore';
    await expect(editorScreen.titleInput()).toHaveCount(0);
    window.location.hash = `#/editor/post/${POST_ID}`;

    await expect.element(avatar()).toBeVisible();
    expect(canvasLocked()).toBe(true);
    expect(asked(polls.requests)).toContain('watch');
  });

  it('keeps an open tab locked when the lease flag is turned off', async () => {
    fakePublishedPost();
    alex();
    const { polls, state } = fakeLease();
    state.other = OTHER_USER;
    const app = await open();
    await expect.element(avatar()).toBeVisible();

    changeLabs(app, { editorLeaseV2: false });
    const sent = polls.requests.length;
    pollNow();

    await expect.poll(() => polls.requests.length).toBeGreaterThan(sent);
    expect(asked(polls.requests).at(-1)).toBe('watch');
    expect(canvasLocked()).toBe(true);
    await expect.element(avatar()).toBeVisible();
  });

  it('reads the latest copy and opens a locked tab once polling is turned off', async () => {
    let current = { title: 'Published example', updated_at: LOADED_AT };
    fakePublishedPost(() => current);
    alex();
    const { state } = fakeLease();
    state.other = OTHER_USER;
    const app = await open();
    await expect.element(avatar()).toBeVisible();

    current = { title: 'Saved by Alex', updated_at: SAVED_LATER_AT };
    changeLabs(app, { editorPresencePolling: false });

    await expect.element(editorScreen.titleInput()).toHaveValue('Saved by Alex');
    await expect.poll(canvasLocked).toBe(false);
  });

  it('stays released when polling is turned back on in an open tab', async () => {
    fakePublishedPost();
    alex();
    const { polls, state } = fakeLease();
    state.other = OTHER_USER;
    const app = await open();
    await expect.element(avatar()).toBeVisible();
    changeLabs(app, { editorPresencePolling: false });
    await expect.poll(canvasLocked).toBe(false);

    const sent = polls.requests.length;
    changeLabs(app, { editorPresencePolling: true });
    await editorScreen.titleInput().fill('Typed after polling came back');

    await expect.poll(() => polls.requests.length).toBeGreaterThan(sent);
    expect(asked(polls.requests.slice(sent))).toEqual(
      polls.requests.slice(sent).map(() => undefined),
    );
    expect(canvasLocked()).toBe(false);
    await expect.element(editorScreen.titleInput()).toHaveValue('Typed after polling came back');
  });

  it('reads the latest copy before opening a locked tab that presence stops answering for', async () => {
    let current = { title: 'Published example', updated_at: LOADED_AT };
    fakePublishedPost(() => current);
    alex();
    const { state } = fakeLease();
    state.other = OTHER_USER;
    await open();
    // Locked behind Alex, not only waiting for the first answer: a tab that never
    // learned of a holder has no reason to read again.
    await expect.element(avatar()).toBeVisible();

    current = { title: 'Saved by Alex', updated_at: SAVED_LATER_AT };
    state.missing = true;
    pollNow();

    await expect.element(editorScreen.titleInput()).toHaveValue('Saved by Alex');
    await expect.poll(canvasLocked).toBe(false);
  });

  it('takes the lease up again once presence answers after a 404', async () => {
    // The poller reads the clock it started with, so the clock is moved from the start.
    vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    fakePublishedPost();
    const { polls, state } = fakeLease();
    await open();
    await expect.poll(canvasLocked).toBe(false);
    await editorScreen.titleInput().fill('Typed before the outage');
    await expect.poll(() => state.mine).toBe(true);

    state.missing = true;
    const sent = polls.requests.length;
    pollNow();
    await expect.poll(() => polls.requests.length).toBeGreaterThan(sent);
    await editorScreen.titleInput().fill('Typed during the outage');
    expect(canvasLocked()).toBe(false);

    // Polling is back on the server and the lease window has passed; Admin's labs are untouched.
    state.missing = false;
    state.mine = false;
    const outage = polls.requests.length;
    // Each try moves past the five-minute wait, however late the 404 was handled.
    await expect
      .poll(() => {
        vi.setSystemTime(Date.now() + 5 * 60_000 + 1_000);
        document.dispatchEvent(new KeyboardEvent('keydown'));
        return asked(polls.requests.slice(outage));
      })
      .toContain('hold');
    await expect.poll(() => state.mine).toBe(true);
    await expect.poll(canvasLocked).toBe(false);
    await expect.element(editorScreen.titleInput()).toHaveValue('Typed during the outage');
  });

  it('shows the lock while it reads the latest copy', async () => {
    fakePublishedPost();
    alex();
    fakeTags([tag({ name: 'News' })]);
    const { state } = fakeLease();
    state.other = OTHER_USER;
    await open();
    await expect.element(avatar()).toBeVisible();
    await editorScreen.settingsToggle().click();
    await expect.element(editorScreen.settingsTagsInput()).toHaveAttribute('disabled');

    let land!: () => void;
    const landed = new Promise<void>((resolve) => {
      land = resolve;
    });
    fakeAdminEndpoint('GET', new RegExp(`^/posts/${POST_ID}/\\?`), async () => {
      await landed;
      return {
        posts: [
          post({
            id: POST_ID,
            status: 'published',
            published_at: LOADED_AT,
            title: 'Saved by Alex',
            updated_at: SAVED_LATER_AT,
          }),
        ],
      };
    });
    state.missing = true;
    pollNow();

    await expect.element(avatar()).not.toBeInTheDocument();
    await expect.element(editorScreen.settingsTagsInput()).toHaveAttribute('disabled');
    land();
    await expect.element(editorScreen.titleInput()).toHaveValue('Saved by Alex');
    await expect.element(editorScreen.settingsTagsInput()).not.toHaveAttribute('disabled');
  });

  it('keeps typing that collided while a read it stopped waiting for was still out', async () => {
    fakeEditorChrome();
    fakeAdminEndpoint('POST', '/presence/leave/', () => new Response(null, { status: 204 }));
    alex();
    const read = new RegExp(`^/posts/${POST_ID}/\\?`);
    const draft = post({
      id: POST_ID,
      status: 'draft',
      published_at: null,
      title: 'Published example',
      updated_at: LOADED_AT,
    });
    fakeAdminEndpoint('GET', read, () => ({ posts: [draft] }));
    const saves = fakeAdminEndpoint(
      'PUT',
      read,
      {
        errors: [
          {
            type: 'UpdateCollisionError',
            code: 'UPDATE_COLLISION',
            message: 'Saving failed! Someone else is editing this post.',
          },
        ],
      },
      { status: 409 },
    );
    const { state } = fakeLease();
    state.other = OTHER_USER;
    await open({ ...LEASE_ON, autosaveDebounceMs: 60_000 });
    await expect.element(avatar()).toBeVisible();

    // Alex saved and left; the read of their copy is slower than the tab waits for.
    const slow = deferred<{ posts: object[] }>();
    const reads = fakeAdminEndpoint('GET', read, () => slow.promise);
    state.other = null;
    pollNow();
    await expect.poll(() => reads.requests.length).toBe(1);
    await expect.poll(canvasLocked, { timeout: 10_000 }).toBe(false);

    await editorScreen.titleInput().fill('Typed after the tab opened');
    await userEvent.keyboard('{Meta>}s{/Meta}');
    await expect.poll(() => saves.requests.length).toBe(1);
    await expect.element(editorScreen.conflictBanner()).toBeVisible();

    slow.resolve({ posts: [{ ...draft, title: 'Saved by Alex', updated_at: SAVED_LATER_AT }] });
    await settleRequests();

    await expect.element(editorScreen.titleInput()).toHaveValue('Typed after the tab opened');
    await expect.element(editorScreen.conflictBanner()).toBeVisible();
  });

  it('asks again whether the copy is current after its reads failed, and locks once it is told it is behind', async () => {
    fakePublishedPost();
    alex();
    const published = post({
      id: POST_ID,
      status: 'published',
      published_at: LOADED_AT,
      title: 'Published example',
      updated_at: LOADED_AT,
    });
    let answer: 'loaded' | 'failing' | 'newer' = 'loaded';
    const reads = fakeAdminEndpoint('GET', new RegExp(`^/posts/${POST_ID}/\\?`), () => {
      if (answer === 'failing') {
        return new Response(null, { status: 500 });
      }
      return answer === 'loaded'
        ? { posts: [published] }
        : { posts: [{ ...published, title: 'Saved by Alex', updated_at: SAVED_LATER_AT }] };
    });
    const { state } = fakeLease();
    state.other = OTHER_USER;
    await open(LEASE_ON);
    await expect.element(avatar()).toBeVisible();

    // Alex saved and left, and neither the catch-up read nor the claim's question gets an answer.
    const answered = reads.requests.length;
    answer = 'failing';
    state.other = null;
    pollNow();
    await expect.poll(canvasLocked, { timeout: 10_000 }).toBe(false);
    await editorScreen.titleInput().fill('Typed on the old copy');
    await expect.poll(() => state.mine).toBe(true);
    await expect.poll(() => reads.requests.length).toBeGreaterThanOrEqual(answered + 2);
    await expect.element(editorScreen.titleInput()).toHaveValue('Typed on the old copy');

    answer = 'newer';
    const notice = page.getByTestId(editorLeaseOutdated);
    await expect.element(notice, { timeout: 15_000 }).toBeVisible();
    await expect.element(editorScreen.titleInput()).toHaveValue('Typed on the old copy');
  }, 30_000);

  it('stays editable against a server that refuses the lease field', async () => {
    fakePublishedPost();
    const polls = fakeAdminEndpoint('POST', '/presence/', ({ body }) =>
      (body as LeaseRequest).presence[0].lease
        ? new Response(JSON.stringify({ errors: [{ type: 'ValidationError', message: 'no' }] }), {
            status: 422,
            headers: { 'Content-Type': 'application/json' },
          })
        : { presence: [{ active: [], serverTime: Date.now() }] },
    );
    await open();
    await expect.poll(() => asked(polls.requests)).toEqual(['watch', undefined]);
    await expect.poll(canvasLocked).toBe(false);
    await expect.element(avatar()).not.toBeInTheDocument();
  });
});

describe('Post editor lease, as reported to Sentry', () => {
  afterEach(closeSentry);

  const sentMessage = (ingest: ReturnType<typeof fakeSentryIngest>, message: string) =>
    sentryEvents(ingest).find((event) => event.message === message);

  it('reports keys refused while someone else edits, once the post opens again', async () => {
    fakePublishedPost();
    alex();
    const ingest = fakeSentryIngest();
    const { state } = fakeLease(() => [
      { userId: OTHER_USER, resourceId: POST_ID, resourceType: 'post', ts: Date.now() },
    ]);
    state.other = OTHER_USER;
    await open({ ...LEASE_ON, boot: sentryBoot() });
    // Locked behind Alex, not only waiting for the first answer, or the keys count as `pending`.
    await expect.element(avatar()).toBeVisible();

    // Into the read-only title, not the body, where a locked editor takes no keys either.
    (editorScreen.titleInput().element() as HTMLTextAreaElement).focus();
    await userEvent.keyboard('xy');
    state.other = null;
    pollNow();
    await expect.poll(canvasLocked).toBe(false);

    await expect
      .poll(() => sentMessage(ingest, 'Editor refused typing while locked'))
      .toMatchObject({
        level: 'warning',
        tags: {
          lock_reason: 'other',
          editor_lease: 'on',
          presence_polling: 'on',
          others_present: '1',
          counted: true,
        },
        contexts: {
          lease_refused: { keys: 2 },
          lease: { last_poll_status: 200, presence_others: 1, tab: expect.any(String) as string },
        },
      });
    // Locked behind someone is not losing the lease.
    expect(sentryEvents(ingest).some((event) => event.tags?.lease_event === 'lost')).toBe(false);
  });

  it('reports typing a lost race put back, by its length only', async () => {
    fakePublishedPost();
    alex();
    const ingest = fakeSentryIngest();
    const { state } = fakeLease();
    await open({ ...LEASE_ON, boot: sentryBoot() });
    await expect.poll(canvasLocked).toBe(false);

    state.other = OTHER_USER;
    await editorScreen.titleInput().fill('Typed a moment too late');
    await expect.poll(canvasLocked).toBe(true);

    await expect.poll(() => sentMessage(ingest, 'Editor lease discarded typing')).toBeDefined();
    const sent = sentMessage(ingest, 'Editor lease discarded typing');
    expect(sent?.tags).toMatchObject({ lease_event: 'race_revert', discard_size: 'under-20' });
    const discard = sent?.contexts?.lease_discard as { chars_before: number; chars_after: number };
    expect(discard.chars_before - discard.chars_after).toBe(
      'Typed a moment too late'.length - 'Published example'.length,
    );
    expect(ingest.requests.some(({ body }) => String(body).includes('Typed a moment'))).toBe(false);
    await Sentry.flush();
    expect(sentMessage(ingest, 'Editor lease locked unsaved work')).toBeUndefined();
  });

  it('reports typing a race lost too late to put back, which stays behind the lock', async () => {
    vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    fakePublishedPost();
    alex();
    const ingest = fakeSentryIngest();
    // Alex's claim lands first, and the answer reaches this tab long after its typing began.
    const { state } = fakeLease(undefined, (ask) => {
      if (ask === 'hold' && state.other === null) {
        state.other = OTHER_USER;
        vi.setSystemTime(Date.now() + 20_000);
      }
    });
    await open({ ...LEASE_ON, boot: sentryBoot() });
    await expect.poll(canvasLocked).toBe(false);

    await editorScreen.titleInput().fill('Typed while Alex claimed');
    await expect.poll(canvasLocked).toBe(true);
    await expect.element(editorScreen.titleInput()).toHaveValue('Typed while Alex claimed');

    await expect
      .poll(() => sentMessage(ingest, 'Editor lease locked unsaved work'))
      .toMatchObject({
        level: 'warning',
        tags: { lease_event: 'locked_unsaved', lease_state: 'free', held_lease: false },
      });
    await Sentry.flush();
    expect(sentMessage(ingest, 'Editor lease discarded typing')).toBeUndefined();
  });

  it.each([
    { arm: 'flag-off', labs: { editorPresencePolling: true } },
    { arm: 'retired-flag', labs: { editorPresencePolling: true, editorLease: true } },
  ])(
    'tags a $arm editor’s events with its arm and reports nothing of a lease',
    async ({ labs }) => {
      fakePublishedPost();
      const ingest = fakeSentryIngest();
      const { polls } = fakeLease();
      await open({ labs, boot: sentryBoot() });
      await expect.poll(() => polls.requests.length).toBeGreaterThan(0);
      await expect
        .poll(() => envelopeItems(ingest).some(({ type }) => type === 'session'))
        .toBe(true);
      await settleRequests();

      Sentry.captureMessage('Acceptance probe');

      await expect
        .poll(() => sentMessage(ingest, 'Acceptance probe'))
        .toMatchObject({
          tags: {
            editor_lease: 'off',
            lease_state: 'off',
            presence_polling: 'on',
            others_present: '0',
          },
        });
      expect(sentMessage(ingest, 'Acceptance probe')?.contexts).not.toHaveProperty('lease');
      expect(
        sentryEvents(ingest).some(({ message }) => /^Editor (lease|refused)/.test(message ?? '')),
      ).toBe(false);
    },
  );

  const typedIn = (ingest: ReturnType<typeof fakeSentryIngest>, text: string) =>
    ingest.requests.some(({ body }) => String(body).includes(text));

  it('keeps answered presence polls out of the breadcrumbs, and the others in', async () => {
    fakePublishedPost();
    const ingest = fakeSentryIngest();
    const { polls, state } = fakeLease();
    await open({ ...LEASE_ON, boot: sentryBoot() });
    for (let i = 0; i < 3; i += 1) {
      const sent = polls.requests.length;
      pollNow();
      await expect.poll(() => polls.requests.length).toBeGreaterThan(sent);
    }
    state.missing = true;
    const sent = polls.requests.length;
    pollNow();
    await expect.poll(() => polls.requests.length).toBeGreaterThan(sent);
    await settleRequests();

    Sentry.captureMessage('Acceptance probe');

    await expect.poll(() => sentMessage(ingest, 'Acceptance probe')).toBeDefined();
    const crumbs = (sentMessage(ingest, 'Acceptance probe')?.breadcrumbs ?? []) as Array<{
      type?: string;
      data?: { url?: string; status_code?: number };
    }>;
    const presence = crumbs.filter(
      ({ type, data }) => type === 'http' && /\/presence\/$/.test(data?.url ?? ''),
    );
    expect(presence.map(({ data }) => data?.status_code)).toEqual([404]);
    expect(crumbs.some(({ type, data }) => type === 'http' && data?.url?.includes('/posts/'))).toBe(
      true,
    );
  });

  it('reports taking over from the writer’s own other tab, with that tab’s word', async () => {
    fakePublishedPost();
    const ingest = fakeSentryIngest();
    const { state, me } = fakeLease();
    state.other = me;
    await open({ ...LEASE_ON, boot: sentryBoot() });
    const otherTab = new BroadcastChannel('ghost-editor-lease');
    onTestFinished(() => otherTab.close());
    otherTab.onmessage = ({ data }: MessageEvent<{ lease: string; from: string }>) => {
      otherTab.postMessage({ type: 'heard', lease: data.lease, from: 'other-tab', to: data.from });
    };

    await avatar().click();
    await card().getByRole('button', { name: 'Edit here' }).click();
    await confirmTakeover('Edit here');

    await expect
      .poll(() => sentMessage(ingest, 'Editor lease taken over')?.tags, { timeout: 7_000 })
      .toEqual(
        expect.objectContaining({
          lease_event: 'took',
          own_tab: true,
          heard: true,
          took_result: 'mine',
          // The state the tab was in as it happened: the scope moves on after.
          lease_state: 'taking',
          counted: true,
        }),
      );
    await editorScreen.titleInput().fill('Typed after taking over');
    Sentry.captureMessage('Acceptance probe');
    await expect.poll(() => sentMessage(ingest, 'Acceptance probe')).toBeDefined();
    expect(typedIn(ingest, 'Typed after taking')).toBe(false);
  });

  it('sends no fail-open with the lease off, however its polls fail, in an open sampled for everything', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    onTestFinished(() => {
      vi.restoreAllMocks();
    });
    fakePublishedPost();
    const ingest = fakeSentryIngest();
    const { polls, state } = fakeLease();
    await open({ labs: { editorPresencePolling: true }, boot: sentryBoot() });
    await expect.poll(() => polls.requests.length).toBeGreaterThan(0);
    state.missing = true;
    const sent = polls.requests.length;
    pollNow();
    await expect.poll(() => polls.requests.length).toBeGreaterThan(sent);
    await settleRequests();

    Sentry.captureMessage('Acceptance probe');
    await expect.poll(() => sentMessage(ingest, 'Acceptance probe')).toBeDefined();
    // Sampled, so the open is reported; nothing of a lease is.
    expect(sentMessage(ingest, 'Editor opened')?.tags).toMatchObject({ editor_lease: 'off' });
    expect(
      sentryEvents(ingest).some(({ message }) => /^Editor (lease|refused)/.test(message ?? '')),
    ).toBe(false);
  });

  it('tags a save that failed after the lease was taken with the loss and how far behind it was', async () => {
    fakeEditorChrome();
    fakeAdminEndpoint('POST', '/presence/leave/', () => new Response(null, { status: 204 }));
    alex();
    const draft = post({ id: POST_ID, status: 'draft', published_at: null, updated_at: LOADED_AT });
    fakeAdminEndpoint('GET', new RegExp(`^/posts/${POST_ID}/\\?`), () => ({
      posts: [{ ...draft, title: 'Published example' }],
    }));
    const saves = fakeAdminEndpoint(
      'PUT',
      new RegExp(`^/posts/${POST_ID}/\\?`),
      () =>
        new Response(
          JSON.stringify({
            errors: [
              {
                type: 'UpdateCollisionError',
                code: 'UPDATE_COLLISION',
                message: 'Saving failed!',
                context: 'Someone else is editing this post.',
                details: {
                  changedFields: ['title'],
                  clientUpdatedAt: LOADED_AT,
                  serverUpdatedAt: SAVED_LATER_AT,
                },
              },
            ],
          }),
          { status: 409, headers: { 'Content-Type': 'application/json' } },
        ),
    );
    const ingest = fakeSentryIngest();
    const { state } = fakeLease();
    await open({ ...LEASE_ON, boot: sentryBoot(), autosaveDebounceMs: 60_000 });
    await expect.poll(canvasLocked).toBe(false);
    await editorScreen.titleInput().fill('Typed before Alex took it');
    await expect.poll(() => state.mine).toBe(true);

    state.mine = false;
    state.other = OTHER_USER;
    pollNow();

    await expect.poll(() => saves.requests.length).toBeGreaterThan(0);
    await expect
      .poll(() => sentryEvents(ingest).find(({ exception }) => exception !== undefined)?.tags)
      .toEqual(
        expect.objectContaining({
          lease_lost_before_save: true,
          editor_lease: 'on',
          lease_state: 'other',
          behind: '1-10min',
        }),
      );
    // Sent once the draft save the loss sent has failed, so the work is known to be stranded.
    await expect
      .poll(() => sentMessage(ingest, 'Editor lease taken over')?.tags)
      .toMatchObject({
        lease_event: 'lost',
        own_tab: false,
        dirty: true,
        post_status: 'draft',
        dirty_age: 'under-2s',
        flush_outcome: 'failed',
      });
    expect(typedIn(ingest, 'Typed before Alex')).toBe(false);
  });

  it('reports an outdated lock and the reload that discarded the typing, by length only', async () => {
    let current = { title: 'Published example', updated_at: LOADED_AT };
    fakePublishedPost(() => current);
    const ingest = fakeSentryIngest();
    fakeLease();
    await open({ ...LEASE_ON, boot: sentryBoot() });
    await expect.poll(canvasLocked).toBe(false);
    current = { title: 'Saved by Alex', updated_at: SAVED_LATER_AT };
    await editorScreen.titleInput().fill('Typed on the old copy');
    const notice = page.getByTestId(editorLeaseOutdated);
    await expect.element(notice).toBeVisible();

    await expect
      .poll(() => sentMessage(ingest, 'Editor lease outdated')?.tags)
      .toEqual(
        expect.objectContaining({
          lease_event: 'claim_behind',
          discard_size: 'under-20',
          post_status: 'published',
          dirty_age: 'under-2s',
          counted: true,
        }),
      );

    await notice.getByRole('button', { name: 'Reload' }).click();
    await page
      .getByTestId(editorLeaseReloadConfirm)
      .getByRole('button', { name: 'Discard and reload' })
      .click();
    await expect.element(editorScreen.titleInput()).toHaveValue('Saved by Alex');
    await expect
      .poll(() => sentMessage(ingest, 'Editor lease discarded typing')?.tags)
      .toEqual(
        expect.objectContaining({
          lease_event: 'reload_discarded',
          discard_size: 'under-20',
          post_status: 'published',
          // As the document was before the reload left nothing unsaved.
          dirty_age: expect.stringMatching(/^(under-2s|2-10s)$/) as string,
        }),
      );
    // The same discard as the reload reporter sees it, in this arm as in the other.
    expect(sentMessage(ingest, 'Editor reload replaced unsaved work')?.tags).toEqual(
      expect.objectContaining({
        editor_lease: 'on',
        reload_source: 'outdated_notice',
        reload_outcome: 'reloaded',
        confirmed: true,
        post_status: 'published',
      }),
    );
    expect(typedIn(ingest, 'Typed on the old')).toBe(false);
    expect(typedIn(ingest, 'Saved by Alex')).toBe(false);
  });
});
