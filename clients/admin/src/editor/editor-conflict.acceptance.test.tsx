import { afterEach, describe, expect, it, onTestFinished } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { buildLexicalParagraph } from '@tryghost/test-data';

import {
  closeSentry,
  currentRoute,
  editorReadLanded,
  fakeAdminEndpoint,
  fakeSentryIngest,
  sentryBoot,
  sentryEvents,
  fakeEditorChrome,
  post,
  renderAdminApp,
  unsavedChangesGuarded,
  withFastAutosave,
  type CapturedEndpointRequest,
  type EndpointCapture,
} from '@test-utils/acceptance';
import { editorScreen } from '@/editor/editor.screen';
import { deferred } from '@/utils/deferred';

const POST_ID = 'abc123';
// A non-editor route, so leaving to it unmounts the editor.
const LEAVE_EDITOR_HASH = '#/restore';
const LOADED_AT = '2026-01-01T00:00:00.000Z';
const THEIR_SAVE_AT = '2026-01-01T09:00:00.000Z';
const AFTER_SAVE_AT = '2026-01-01T10:00:00.000Z';
const MY_IMAGE = 'https://example.com/content/images/mine.jpg';
const THEIR_IMAGE = 'https://example.com/content/images/theirs.jpg';
const READ_ROUTE = new RegExp(`^/posts/${POST_ID}/\\?`);

// Captured before any test stubs it, so afterEach can put it back. Normally
// undefined: `clipboard` lives on the prototype, not as an own property.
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

function postIn(request: CapturedEndpointRequest | undefined): Record<string, unknown> {
  const body = request?.body as { posts: Record<string, unknown>[] } | undefined;
  return body?.posts[0] ?? {};
}

function featureImageSrc(): string | null {
  return editorScreen.featureImage().element().querySelector('img')?.getAttribute('src') ?? null;
}

function toastWithText(text: string | RegExp) {
  return page.getByText(text);
}

const mine = () =>
  post({
    id: POST_ID,
    title: 'Hello from React',
    slug: 'hello-from-react',
    status: 'draft',
    lexical: buildLexicalParagraph('Hello from React'),
    updated_at: LOADED_AT,
    published_at: null,
    tags: [],
    feature_image: MY_IMAGE,
  });

const theirs = (overrides: Partial<ReturnType<typeof mine>> = {}) => ({
  ...mine(),
  title: 'Hello from someone else',
  lexical: buildLexicalParagraph('Their version of the body'),
  updated_at: THEIR_SAVE_AT,
  feature_image: THEIR_IMAGE,
  ...overrides,
});

/**
 * A post another writer moves on mid-session: every update is refused with the
 * collision the server raises for a stale `updated_at`, and from the first
 * refusal the read serves their version instead.
 */
function fakeCollidingPost() {
  fakeEditorChrome();
  fakeAdminEndpoint('GET', /^\/slugs\/post\//, ({ url }) => ({
    slugs: [{ slug: decodeURIComponent(url.split('/slugs/post/')[1].split('/')[0]) }],
  }));

  let saves = 0;
  const readApi = fakeAdminEndpoint('GET', READ_ROUTE, () => ({
    posts: [saves === 0 ? mine() : theirs()],
  }));

  const saveApi = fakeAdminEndpoint(
    'PUT',
    READ_ROUTE,
    () => {
      saves += 1;
      return {
        errors: [
          {
            code: 'UPDATE_COLLISION',
            type: 'UpdateCollisionError',
            message: 'Saving failed! Someone else is editing this post.',
          },
        ],
      };
    },
    { status: 409 },
  );

  return { readApi, saveApi };
}

const scheduled = (overrides: Partial<ReturnType<typeof mine>> = {}) => ({
  ...mine(),
  status: 'scheduled',
  published_at: '2030-01-01T09:00:00.000Z',
  ...overrides,
});

// Core refuses a stale `scheduled` update with this body ahead of its collision
// check; from that refusal on, the read serves the post the scheduler published.
function fakePostPublishedBySchedule() {
  fakeEditorChrome();

  let refused = false;
  fakeAdminEndpoint('GET', READ_ROUTE, () => ({
    posts: [refused ? scheduled({ status: 'published', updated_at: THEIR_SAVE_AT }) : scheduled()],
  }));

  return fakeAdminEndpoint(
    'PUT',
    READ_ROUTE,
    () => {
      refused = true;
      return {
        errors: [
          {
            type: 'ValidationError',
            message: 'Validation error, cannot edit post.',
            context: 'Your post is already published, please reload your page.',
          },
        ],
      };
    },
    { status: 422 },
  );
}

/**
 * A later handler for the same route wins, so the read's behaviour is changed
 * by declaring the next one mid-test rather than by a flag the fake reads.
 */
function readAnswers(status: number, body: object) {
  return fakeAdminEndpoint('GET', READ_ROUTE, body, { status });
}

const readFails = (status: number) =>
  readAnswers(status, { errors: [{ type: 'InternalServerError', message: 'Boom' }] });

const saveFails = (status: number) =>
  fakeAdminEndpoint(
    'PUT',
    READ_ROUTE,
    { errors: [{ type: 'NotFoundError', message: 'Post not found' }] },
    { status },
  );

async function appendToBody(text: string) {
  const body = editorScreen.body();
  // One input event: a fast autosave must not split a keyboard sequence into several saves.
  await body.fill(`${body.element().textContent ?? ''}${text}`);
}

/** A keystroke React handles at once, against whatever tree is mounted. */
function typeInto(field: HTMLTextAreaElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, value);
  field.dispatchEvent(new Event('input', { bubbles: true }));
}

async function collide(saveApi: EndpointCapture) {
  await expect.element(editorScreen.body()).toMatchTextContent('Hello from React');
  await appendToBody(' and more');
  await expect.poll(() => saveApi.requests.length).toBe(1);
  await expect.element(editorScreen.conflictBanner()).toBeVisible();
}

/**
 * What the writer can do once the server has refused their save: take the other
 * writer's version, or keep their own words before they do. A reload that fails
 * must leave all of that standing rather than replacing the screen.
 */
describe('Post editor update collision', () => {
  afterEach(() => {
    if (originalClipboard) {
      Object.defineProperty(navigator, 'clipboard', originalClipboard);
    } else {
      delete (navigator as { clipboard?: unknown }).clipboard;
    }
  });

  it('asks before a reload discards unsaved work, and cancelling keeps it', async () => {
    const { readApi, saveApi } = fakeCollidingPost();
    await renderAdminApp(`/editor/post/${POST_ID}`, withFastAutosave());
    await collide(saveApi);
    const readsBefore = readApi.requests.length;

    await editorScreen.reloadAfterConflict().click();

    await expect.element(editorScreen.conflictReloadConfirm()).toBeVisible();
    await editorScreen.cancelConflictReload().click();

    await expect(editorScreen.conflictReloadConfirm()).toHaveCount(0);
    expect(readApi.requests.length).toBe(readsBefore);
    await expect.element(editorScreen.body()).toMatchTextContent('Hello from React and more');
    await expect.element(editorScreen.conflictBanner()).toBeVisible();
  });

  it('protects conflicted work on leave and clears the guard after reloading', async () => {
    const { saveApi } = fakeCollidingPost();
    await renderAdminApp(`/editor/post/${POST_ID}`, withFastAutosave());
    await collide(saveApi);
    await expect.poll(unsavedChangesGuarded).toBe(true);

    await editorScreen.backLink('post').click();
    await expect.element(editorScreen.leaveDialog()).toBeVisible();
    await editorScreen.stayInEditor().click();
    await expect(editorScreen.leaveDialog()).toHaveCount(0);
    await expect.element(editorScreen.body()).toMatchTextContent('Hello from React and more');

    await editorScreen.reloadAfterConflict().click();
    await editorScreen.confirmConflictReload().click();
    await expect.element(editorScreen.body()).toMatchTextContent('Their version of the body');
    await expect.poll(unsavedChangesGuarded).toBe(false);
    await editorScreen.backLink('post').click();

    await expect.poll(currentRoute).toBe('/posts');
    await expect(editorScreen.leaveDialog()).toHaveCount(0);
    expect(saveApi.requests.length).toBe(1);
  });

  it('reloads without asking when only the refused save makes the post dirty', async () => {
    const { readApi, saveApi } = fakeCollidingPost();
    await renderAdminApp(`/editor/post/${POST_ID}`, withFastAutosave());

    await expect.element(editorScreen.body()).toMatchTextContent('Hello from React');
    await editorScreen.titleInput().fill('Renamed by me');
    await editorScreen.body().click();
    await expect.poll(() => saveApi.requests.length).toBe(1);
    await expect.element(editorScreen.conflictBanner()).toBeVisible();

    // The writer puts the title back: nothing of theirs is left to discard,
    // even though the refused save still counts the post as dirty.
    await editorScreen.titleInput().fill('Hello from React');
    const readsBefore = readApi.requests.length;

    await editorScreen.reloadAfterConflict().click();

    await expect.poll(() => readApi.requests.length).toBe(readsBefore + 1);
    await expect(editorScreen.conflictReloadConfirm()).toHaveCount(0);
    await expect.element(editorScreen.titleInput()).toHaveValue('Hello from someone else');
  });

  it('replaces the post with the server copy, ignores the outgoing editor and saves against its version next', async () => {
    const { readApi, saveApi } = fakeCollidingPost();
    await renderAdminApp(`/editor/post/${POST_ID}`, withFastAutosave());
    await collide(saveApi);
    const readsBefore = readApi.requests.length;
    expect(featureImageSrc()).toBe(MY_IMAGE);

    // The banner goes in the store's re-render, before the editor remounts: a keystroke
    // then reaches the outgoing title.
    const banner = editorScreen.conflictBanner().element();
    const outgoingTitle = editorScreen.titleInput().element() as HTMLTextAreaElement;
    let typedBetween = false;
    const observer = new MutationObserver(() => {
      if (banner.isConnected) {
        return;
      }
      observer.disconnect();
      typedBetween = outgoingTitle.isConnected;
      typeInto(outgoingTitle, 'Hello from React, retitled late');
    });
    observer.observe(document.body, { childList: true, subtree: true });
    onTestFinished(() => observer.disconnect());

    await editorScreen.reloadAfterConflict().click();
    await editorScreen.confirmConflictReload().click();

    // The reload reads through the editor's own request options.
    await expect.poll(() => readApi.requests.length).toBe(readsBefore + 1);
    expect(readApi.lastRequest?.url ?? '').toContain('formats=mobiledoc%2Clexical');

    await expect.element(editorScreen.body()).toMatchTextContent('Their version of the body');
    await expect.element(editorScreen.titleInput()).toHaveValue('Hello from someone else');
    await expect.poll(featureImageSrc).toBe(THEIR_IMAGE);
    await expect(editorScreen.conflictBanner()).toHaveCount(0);
    expect(typedBetween).toBe(true);

    await appendToBody(' plus mine');

    await expect.poll(() => saveApi.requests.length).toBe(2);
    expect(postIn(saveApi.lastRequest)).toMatchObject({
      id: POST_ID,
      title: 'Hello from someone else',
      updated_at: THEIR_SAVE_AT,
    });
  });

  it('keeps the accepted server copy in the editor query cache', async () => {
    const { saveApi } = fakeCollidingPost();
    await renderAdminApp(`/editor/post/${POST_ID}`, withFastAutosave());
    await collide(saveApi);

    await editorScreen.reloadAfterConflict().click();
    await editorScreen.confirmConflictReload().click();
    await expect.element(editorScreen.titleInput()).toHaveValue('Hello from someone else');

    window.location.hash = LEAVE_EDITOR_HASH;
    await expect(editorScreen.titleInput()).toHaveCount(0);
    // Reopening reads the post again, so only a failed read opens the cached copy.
    const failedRead = readFails(500);
    window.location.hash = `#/editor/post/${POST_ID}`;

    await expect.element(editorScreen.titleInput()).toHaveValue('Hello from someone else');
    expect(failedRead.requests.length).toBeGreaterThan(0);
  });

  it('keeps an older in-flight read from replacing the accepted cache', async () => {
    const { saveApi } = fakeCollidingPost();
    await renderAdminApp(`/editor/post/${POST_ID}`, withFastAutosave());
    await collide(saveApi);

    await editorScreen.reloadAfterConflict().click();
    await editorScreen.confirmConflictReload().click();
    await expect.element(editorScreen.titleInput()).toHaveValue('Hello from someone else');

    const beforeLatest = theirs({
      title: 'Server copy before latest',
      updated_at: AFTER_SAVE_AT,
    });
    const pendingRead = deferred<{ posts: ReturnType<typeof theirs>[] }>();
    const staleRead = fakeAdminEndpoint('GET', READ_ROUTE, () => pendingRead.promise);
    const acceptedSave = fakeAdminEndpoint('PUT', READ_ROUTE, () => ({
      posts: [beforeLatest],
    }));

    await appendToBody(' accepted first');
    await expect.poll(() => acceptedSave.requests.length).toBe(1);
    await expect.poll(() => staleRead.requests.length).toBe(1);

    const collisionSave = fakeAdminEndpoint(
      'PUT',
      READ_ROUTE,
      {
        errors: [
          {
            code: 'UPDATE_COLLISION',
            type: 'UpdateCollisionError',
            message: 'Saving failed! Someone else is editing this post.',
          },
        ],
      },
      { status: 409 },
    );
    await appendToBody(' then conflicted');
    await expect.poll(() => collisionSave.requests.length).toBe(1);
    await expect.element(editorScreen.conflictBanner()).toBeVisible();

    const latest = theirs({
      title: 'Latest server copy',
      updated_at: '2026-01-01T11:00:00.000Z',
    });
    readAnswers(200, { posts: [latest] });
    await editorScreen.reloadAfterConflict().click();
    await editorScreen.confirmConflictReload().click();
    await expect.element(editorScreen.titleInput()).toHaveValue('Latest server copy');

    // The network work cannot be aborted by this fake, so let its older value
    // arrive after the accepted reload. React Query must ignore it.
    pendingRead.resolve({ posts: [beforeLatest] });
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });

    window.location.hash = LEAVE_EDITOR_HASH;
    await expect(editorScreen.titleInput()).toHaveCount(0);
    // A failed read reopens the cached copy, which must be the accepted one.
    readFails(500);
    window.location.hash = `#/editor/post/${POST_ID}`;

    await expect.element(editorScreen.titleInput()).toHaveValue('Latest server copy');
  });

  it('accepts a newer detail read that finishes before an older reload', async () => {
    const { saveApi } = fakeCollidingPost();
    const { queryClient } = await renderAdminApp(`/editor/post/${POST_ID}`, withFastAutosave());
    await collide(saveApi);

    await editorScreen.reloadAfterConflict().click();
    await editorScreen.confirmConflictReload().click();
    await expect.element(editorScreen.titleInput()).toHaveValue('Hello from someone else');

    const afterSave = theirs({ updated_at: AFTER_SAVE_AT });
    const pendingDetailRead = deferred<{ posts: ReturnType<typeof theirs>[] }>();
    const detailRead = fakeAdminEndpoint('GET', READ_ROUTE, () => pendingDetailRead.promise);
    const acceptedSave = fakeAdminEndpoint('PUT', READ_ROUTE, () => ({ posts: [afterSave] }));

    await appendToBody(' accepted first');
    await expect.poll(() => acceptedSave.requests.length).toBe(1);
    await expect.poll(() => detailRead.requests.length).toBe(1);

    const collisionSave = fakeAdminEndpoint(
      'PUT',
      READ_ROUTE,
      {
        errors: [
          {
            code: 'UPDATE_COLLISION',
            type: 'UpdateCollisionError',
            message: 'Saving failed! Someone else is editing this post.',
          },
        ],
      },
      { status: 409 },
    );
    await appendToBody(' then conflicted');
    await expect.poll(() => collisionSave.requests.length).toBe(1);
    await expect.element(editorScreen.conflictBanner()).toBeVisible();

    const pendingReload = deferred<{ posts: ReturnType<typeof theirs>[] }>();
    const reloadRead = fakeAdminEndpoint('GET', READ_ROUTE, () => pendingReload.promise);
    await editorScreen.reloadAfterConflict().click();
    await editorScreen.confirmConflictReload().click();
    await expect.poll(() => reloadRead.requests.length).toBe(1);

    const newest = theirs({
      title: 'Newest detail response',
      updated_at: '2026-01-01T11:00:00.000Z',
    });
    pendingDetailRead.resolve({ posts: [newest] });
    await editorReadLanded(queryClient, newest);
    pendingReload.resolve({
      posts: [
        theirs({
          title: 'Older reload response',
          updated_at: '2026-01-01T10:30:00.000Z',
        }),
      ],
    });

    await expect.element(editorScreen.titleInput()).toHaveValue('Newest detail response');
    await expect(editorScreen.conflictBanner()).toHaveCount(0);

    window.location.hash = LEAVE_EDITOR_HASH;
    await expect(editorScreen.titleInput()).toHaveCount(0);
    // A failed read reopens the cached copy, which must be the newest one.
    readFails(500);
    window.location.hash = `#/editor/post/${POST_ID}`;

    await expect.element(editorScreen.titleInput()).toHaveValue('Newest detail response');
  });

  it('keeps the editor standing when the reload cannot read the post, and retries later', async () => {
    const { saveApi } = fakeCollidingPost();
    await renderAdminApp(`/editor/post/${POST_ID}`, withFastAutosave());
    await collide(saveApi);

    const failedRead = readFails(500);
    await editorScreen.reloadAfterConflict().click();
    await editorScreen.confirmConflictReload().click();

    await expect.poll(() => failedRead.requests.length).toBe(1);
    await expect.element(toastWithText('Couldn’t reload this post')).toBeVisible();
    await expect.element(editorScreen.body()).toMatchTextContent('Hello from React and more');
    await expect.element(editorScreen.conflictBanner()).toBeVisible();
    await expect(editorScreen.loadError()).toHaveCount(0);

    const servingRead = readAnswers(200, { posts: [theirs()] });
    await editorScreen.reloadAfterConflict().click();
    await editorScreen.confirmConflictReload().click();

    await expect.poll(() => servingRead.requests.length).toBe(1);
    await expect.element(editorScreen.body()).toMatchTextContent('Their version of the body');
    await expect(editorScreen.conflictBanner()).toHaveCount(0);
  });

  it.each<[string, () => Record<string, unknown>]>([
    ['has no collision token', () => ({ ...theirs(), updated_at: null })],
    ['has a malformed collision token', () => theirs({ updated_at: 'not-a-date' })],
    ['has the rejected collision token', () => theirs({ updated_at: LOADED_AT })],
    ['has an older collision token', () => theirs({ updated_at: '2025-12-31T23:59:59.000Z' })],
    ['belongs to another post', () => theirs({ id: 'someone-else' })],
  ])('keeps local content when the reload response %s', async (_label, invalidRecordOf) => {
    const { saveApi } = fakeCollidingPost();
    await renderAdminApp(`/editor/post/${POST_ID}`, withFastAutosave());
    await collide(saveApi);

    const invalidRead = readAnswers(200, { posts: [invalidRecordOf()] });
    await editorScreen.reloadAfterConflict().click();
    await editorScreen.confirmConflictReload().click();

    await expect.poll(() => invalidRead.requests.length).toBe(1);
    await expect.element(toastWithText('Couldn’t reload this post')).toBeVisible();
    await expect.element(editorScreen.titleInput()).toHaveValue('Hello from React');
    await expect.element(editorScreen.body()).toMatchTextContent('Hello from React and more');
    await expect.element(editorScreen.conflictBanner()).toBeVisible();
  });

  it('keeps local content when a save starts before the reload answers', async () => {
    const { saveApi } = fakeCollidingPost();
    await renderAdminApp(`/editor/post/${POST_ID}`, withFastAutosave());
    await collide(saveApi);

    const pendingRead = deferred<{ posts: ReturnType<typeof theirs>[] }>();
    const reloadRead = fakeAdminEndpoint('GET', READ_ROUTE, () => pendingRead.promise);
    const pendingSave = deferred<object>();
    const retrySave = fakeAdminEndpoint('PUT', READ_ROUTE, () => pendingSave.promise, {
      status: 409,
    });

    await editorScreen.reloadAfterConflict().click();
    await editorScreen.confirmConflictReload().click();
    await expect.poll(() => reloadRead.requests.length).toBe(1);

    await userEvent.keyboard('{Meta>}s{/Meta}');
    await expect.poll(() => retrySave.requests.length).toBe(1);
    pendingRead.resolve({ posts: [theirs()] });

    await expect.element(toastWithText('Couldn’t reload this post')).toBeVisible();
    await expect.element(editorScreen.titleInput()).toHaveValue('Hello from React');
    await expect.element(editorScreen.body()).toMatchTextContent('Hello from React and more');

    pendingSave.resolve({
      errors: [
        {
          code: 'UPDATE_COLLISION',
          type: 'UpdateCollisionError',
          message: 'Saving failed! Someone else is editing this post.',
        },
      ],
    });
    await expect.element(editorScreen.conflictBanner()).toBeVisible();
    await expect.element(editorScreen.body()).toMatchTextContent('Hello from React and more');
  });

  it('keeps what the writer types while a confirmed reload reads, and says it did not reload', async () => {
    const { saveApi } = fakeCollidingPost();
    await renderAdminApp(`/editor/post/${POST_ID}`, withFastAutosave());
    await collide(saveApi);

    const pendingRead = deferred<{ posts: ReturnType<typeof theirs>[] }>();
    const reloadRead = fakeAdminEndpoint('GET', READ_ROUTE, () => pendingRead.promise);
    await editorScreen.reloadAfterConflict().click();
    await editorScreen.confirmConflictReload().click();
    await expect.poll(() => reloadRead.requests.length).toBe(1);

    // The confirm covered what was unsaved then, not what is typed after it.
    await appendToBody(' typed while it read');
    pendingRead.resolve({ posts: [theirs()] });

    await expect.element(toastWithText('Couldn’t reload this post')).toBeVisible();
    await expect
      .element(editorScreen.body())
      .toMatchTextContent('Hello from React and more typed while it read');
    await expect.element(editorScreen.conflictBanner()).toBeVisible();
  });

  it('follows the status the other writer left the post in', async () => {
    const { saveApi } = fakeCollidingPost();
    await renderAdminApp(`/editor/post/${POST_ID}`, withFastAutosave());
    await collide(saveApi);

    await expect.element(editorScreen.status()).toMatchTextContent('Draft');
    readAnswers(200, {
      posts: [theirs({ status: 'published', published_at: THEIR_SAVE_AT })],
    });

    await editorScreen.reloadAfterConflict().click();
    await editorScreen.confirmConflictReload().click();

    // A stale chip would offer Draft for a post the next save publishes.
    await expect.element(editorScreen.status()).toMatchTextContent('Published');
  });

  it.each([
    ['public', 'paid', 'Paid members only'],
    ['paid', 'public', 'No effect while post is public'],
  ] as const)(
    'updates the paywall after reloading access from %s to %s',
    async (initialVisibility, reloadedVisibility, expectedLabel) => {
      const { saveApi } = fakeCollidingPost();
      readAnswers(200, { posts: [{ ...mine(), visibility: initialVisibility }] });
      await renderAdminApp(
        `/editor/post/${POST_ID}`,
        withFastAutosave({ labs: { paywallImprovements: true } }),
      );
      await collide(saveApi);

      const lexical = JSON.parse(buildLexicalParagraph('Their version of the body')) as {
        root: { children: unknown[] };
      };
      lexical.root.children.unshift({ type: 'paywall', version: 1 });
      readAnswers(200, {
        posts: [theirs({ visibility: reloadedVisibility, lexical: JSON.stringify(lexical) })],
      });
      await editorScreen.reloadAfterConflict().click();
      await editorScreen.confirmConflictReload().click();

      await expect.element(editorScreen.titleInput()).toHaveValue('Hello from someone else');
      await expect.element(editorScreen.body()).toMatchTextContent(expectedLabel);
      await expect(editorScreen.conflictBanner()).toHaveCount(0);
    },
  );

  it('keeps the reloaded status when a later read answers with the copy it replaced', async () => {
    const { saveApi } = fakeCollidingPost();
    await renderAdminApp(`/editor/post/${POST_ID}`, withFastAutosave());
    await collide(saveApi);

    readAnswers(200, {
      posts: [theirs({ status: 'published', published_at: THEIR_SAVE_AT })],
    });
    await editorScreen.reloadAfterConflict().click();
    await editorScreen.confirmConflictReload().click();
    await expect.element(editorScreen.status()).toMatchTextContent('Published');

    // The save lands and invalidates the screen's query, whose refetch answers
    // with the draft the reload replaced. A read older than what the editor
    // holds must not roll the post back to it.
    const acceptedSave = fakeAdminEndpoint('PUT', READ_ROUTE, () => ({
      posts: [
        theirs({
          status: 'published',
          published_at: THEIR_SAVE_AT,
          updated_at: AFTER_SAVE_AT,
        }),
      ],
    }));
    const staleRead = readAnswers(200, { posts: [mine()] });

    await appendToBody(' plus mine');
    await userEvent.keyboard('{Meta>}s{/Meta}');

    await expect.poll(() => acceptedSave.requests.length).toBe(1);
    await expect.poll(() => staleRead.requests.length).toBeGreaterThan(0);
    await expect.element(editorScreen.status()).toMatchTextContent('Published');
  });

  it.each<[string, () => EndpointCapture]>([
    ['the read is a not-found', () => readFails(404)],
    ['the read comes back empty', () => readAnswers(200, { posts: [] })],
  ])(
    'says the post is gone rather than losing the content when %s',
    async (_label, missingReadOf) => {
      const copied = recordClipboard();
      const { saveApi } = fakeCollidingPost();
      await renderAdminApp(`/editor/post/${POST_ID}`, withFastAutosave());
      await collide(saveApi);

      const missingRead = missingReadOf();
      await editorScreen.reloadAfterConflict().click();
      await editorScreen.confirmConflictReload().click();

      await expect.poll(() => missingRead.requests.length).toBe(1);
      await expect
        .element(editorScreen.conflictBanner())
        .toMatchTextContent('This post has been deleted');
      await expect.element(editorScreen.body()).toMatchTextContent('Hello from React and more');
      await expect(editorScreen.notFound()).toHaveCount(0);

      // The way out of a deleted post is the copy, so it has to still be there.
      await editorScreen.copyConflictedContent().click();

      await expect.poll(() => copied.length).toBe(1);
      expect(copied[0]).toContain('Hello from React and more');

      const missingSave = saveFails(404);
      await userEvent.keyboard('{Meta>}s{/Meta}');

      await expect.poll(() => missingSave.requests.length).toBe(1);
      await expect
        .element(editorScreen.conflictBanner())
        .toMatchTextContent('This post has been deleted');
      await expect.element(editorScreen.copyConflictedContent()).toBeVisible();
    },
  );

  it('copies the unsaved title and body so the writer keeps their words', async () => {
    const copied = recordClipboard();
    const { saveApi } = fakeCollidingPost();
    await renderAdminApp(`/editor/post/${POST_ID}`, withFastAutosave());
    await collide(saveApi);

    await editorScreen.copyConflictedContent().click();

    await expect.poll(() => copied.length).toBe(1);
    expect(copied[0]).toBe('Hello from React\n\nHello from React and more');
  });

  it('offers a reload when Update finds the post already published by its schedule', async () => {
    const copied = recordClipboard();
    const saveApi = fakePostPublishedBySchedule();
    await renderAdminApp(`/editor/post/${POST_ID}`, withFastAutosave());
    await expect.element(editorScreen.body()).toMatchTextContent('Hello from React');
    await expect.element(editorScreen.status()).toMatchTextContent('Scheduled');

    await appendToBody(' and more');
    await userEvent.hover(editorScreen.titleInput());
    await expect.element(editorScreen.updateButton()).toBeEnabled();
    await editorScreen.updateButton().click();

    await expect.poll(() => saveApi.requests.length).toBe(1);
    expect(postIn(saveApi.lastRequest)).toMatchObject({ status: 'scheduled' });
    await expect.element(editorScreen.conflictBanner()).toBeVisible();
    await expect(editorScreen.saveError()).toHaveCount(0);

    await editorScreen.copyConflictedContent().click();
    await expect.poll(() => copied.length).toBe(1);
    expect(copied[0]).toContain('Hello from React and more');

    await editorScreen.reloadAfterConflict().click();
    await editorScreen.confirmConflictReload().click();

    await expect.element(editorScreen.status()).toMatchTextContent('Published');
    await expect.element(editorScreen.body()).toMatchTextContent(/^Hello from React$/);
    await expect(editorScreen.conflictBanner()).toHaveCount(0);
    await expect.element(editorScreen.updateButton()).toBeDisabled();

    // An Update that still said `scheduled` would be refused again.
    const nextSave = fakeAdminEndpoint('PUT', READ_ROUTE, () => ({
      posts: [scheduled({ status: 'published', updated_at: AFTER_SAVE_AT })],
    }));
    await appendToBody(' after publishing');
    await userEvent.hover(editorScreen.titleInput());
    await expect.element(editorScreen.updateButton()).toBeEnabled();
    await editorScreen.updateButton().click();

    await expect.poll(() => nextSave.requests.length).toBe(1);
    expect(postIn(nextSave.lastRequest)).toMatchObject({
      status: 'published',
      updated_at: THEIR_SAVE_AT,
    });
  });
});

describe('Post editor update collision, as reported to Sentry', () => {
  afterEach(closeSentry);

  it('reports unsaved work a confirmed reload replaced, by length only, with the lease off', async () => {
    const ingest = fakeSentryIngest();
    const { saveApi } = fakeCollidingPost();
    await renderAdminApp(`/editor/post/${POST_ID}`, withFastAutosave({ boot: sentryBoot() }));
    await collide(saveApi);

    await editorScreen.reloadAfterConflict().click();
    await editorScreen.confirmConflictReload().click();
    await expect.element(editorScreen.body()).toMatchTextContent('Their version of the body');

    const replaced = () =>
      sentryEvents(ingest).find(({ message }) => message === 'Editor reload replaced unsaved work');
    await expect
      .poll(() => replaced()?.tags)
      .toEqual(
        expect.objectContaining({
          editor_lease: 'off',
          reload_source: 'conflict_banner',
          reload_outcome: 'reloaded',
          confirmed: true,
          unsaved: true,
          dirty_age: expect.stringMatching(/^(under-2s|2-10s)$/) as string,
          post_type: 'post',
          post_status: 'draft',
        }),
      );
    expect(replaced()?.contexts?.reload).toEqual({
      // 'Hello from React' over 'Hello from React and more'; their title over their body.
      chars_before: 43,
      chars_after: 50,
      dirty_ms: expect.any(Number) as number,
      read_ms: expect.any(Number) as number,
    });
    // Lengths and durations only: neither copy's words leave the page.
    const sent = JSON.stringify(replaced());
    expect(sent).not.toContain('Hello from React');
    expect(sent).not.toContain('Their version');
    expect(sent).not.toContain('and more');
    // Nor in anything else this editor sent.
    expect(ingest.requests.some(({ body }) => String(body).includes('and more'))).toBe(false);
  });
});
