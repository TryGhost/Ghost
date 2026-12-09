import { LoginPage, PostEditorPage, SidebarPage } from '@/admin-pages';
import { createPostFactory } from '@/data-factory';
import { editorSecondaryInstance } from '@tryghost/test-data/selectors/editor';
import { expect, test, withIsolatedPage } from '@/helpers/playwright';
import type { Browser, Locator, Page, WebSocketRoute } from '@playwright/test';

// Two staff users edit one draft at the same time, each in a browser of their
// own, against a real Ghost: tickets from the Admin API, the WebSocket endpoint
// on Ghost's server, and saves by the server into the database.

const TICKETS = '/ghost/api/admin/collaboration/tickets/';
const SAVE = '/ghost/api/admin/collaboration/save/';

// A one-pixel image, so the image card has something to show without the network
const PIXEL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

const text = (value: string) => ({
  detail: 0,
  format: 0,
  mode: 'normal',
  style: '',
  text: value,
  type: 'extended-text',
  version: 1,
});

const paragraph = (value: string) => ({
  children: [text(value)],
  direction: null,
  format: '',
  indent: 0,
  type: 'paragraph',
  version: 1,
});

const body = (...children: unknown[]) =>
  JSON.stringify({
    root: { children, direction: null, format: '', indent: 0, type: 'root', version: 1 },
  });

/** A body paragraph, then a callout, an image with a caption, and a header card. */
const STORED = body(
  paragraph('Stored paragraph.'),
  {
    type: 'callout',
    version: 1,
    calloutText: '<p><span style="white-space: pre-wrap;">Stored callout.</span></p>',
    calloutEmoji: '💡',
    backgroundColor: 'blue',
  },
  {
    type: 'image',
    version: 1,
    src: PIXEL,
    width: 1,
    height: 1,
    title: '',
    alt: '',
    caption: '<span style="white-space: pre-wrap;">Stored caption.</span>',
    cardWidth: 'regular',
    href: '',
  },
  {
    type: 'header',
    version: 2,
    size: 'small',
    style: 'dark',
    buttonEnabled: false,
    header: '<span style="white-space: pre-wrap;">Stored heading.</span>',
    subheader: '',
    backgroundImageSrc: '',
    backgroundColor: '#000000',
    textColor: '#FFFFFF',
    alignment: 'center',
    layout: 'regular',
  },
  paragraph('Last paragraph.'),
);

interface StoredCard {
  type: string;
  children?: Array<{ text?: string }>;
  calloutText?: string;
  caption?: string;
  header?: string;
}

interface StoredPost {
  lexical: string;
  status: string;
  updated_at: string;
}

async function readPost(page: Page, postId: string): Promise<StoredPost> {
  const response = await page.request.get(`/ghost/api/admin/posts/${postId}/?formats=lexical`);
  expect(response.status()).toBe(200);
  const { posts } = (await response.json()) as { posts: StoredPost[] };
  return posts[0];
}

/** Has the room save now, then reads the post as the database holds it. */
async function savedPost(page: Page, postId: string) {
  const response = await page.request.post(SAVE, {
    data: { collaboration: [{ post_id: postId }] },
  });
  expect(response.status()).toBe(200);
  const post = await readPost(page, postId);
  const cards = (JSON.parse(post.lexical) as { root: { children: StoredCard[] } }).root.children;
  return { post, cards };
}

/** One person's editor: the page object, and where each kind of text is in it. */
class Collaborator {
  readonly page: Page;
  readonly editor: PostEditorPage;
  readonly firstParagraph: Locator;
  readonly paragraphs: Locator;
  readonly callout: Locator;
  readonly calloutText: Locator;
  readonly image: Locator;
  readonly caption: Locator;
  readonly header: Locator;
  readonly heading: Locator;

  constructor(page: Page) {
    this.page = page;
    this.editor = new PostEditorPage(page);
    const document = this.editor.lexicalEditor;
    this.paragraphs = document.locator(':scope > p');
    this.firstParagraph = this.paragraphs.first();
    this.callout = document.locator('[data-kg-card="callout"]');
    this.calloutText = this.callout.locator('[data-lexical-slot="calloutText"]');
    this.image = document.locator('[data-kg-card="image"]');
    this.caption = this.image.locator('[data-lexical-slot="caption"]');
    this.header = document.locator('[data-kg-card="header"]');
    this.heading = this.header.locator('[data-lexical-slot="header"]');
  }

  /** Opens the post and waits for the shared document to arrive. */
  async open(postId: string) {
    await this.editor.gotoPost(postId);
    await expect(this.firstParagraph).toContainText('Stored paragraph.');
  }

  /** Puts the caret at the end of a piece of text and types. */
  async typeAtEndOf(target: Locator, value: string) {
    await target.click();
    await this.page.keyboard.press('End');
    await this.page.keyboard.type(value);
  }

  /** Opens a card for editing, then types at the end of one of its fields. */
  async typeInCardField(card: Locator, field: Locator, value: string) {
    await card.click();
    await card.dblclick();
    await this.typeAtEndOf(field, value);
  }
}

/**
 * Stands between a page and the collaboration endpoint, so a test can cut the
 * connection and hold it down, as a network that drops does.
 */
async function controlConnection(page: Page) {
  let isDown = false;
  let connections = 0;
  const open = new Set<{ page: WebSocketRoute; server: WebSocketRoute }>();

  await page.routeWebSocket(/\/collaboration\/ws\//, (route) => {
    if (isDown) {
      void route.close({ code: 1001, reason: 'offline' });
      return;
    }
    connections += 1;
    const server = route.connectToServer();
    const pair = { page: route, server };
    open.add(pair);
    route.onMessage((message) => server.send(message));
    server.onMessage((message) => route.send(message));
    route.onClose((code, reason) => {
      open.delete(pair);
      void server.close({ code, reason });
    });
    server.onClose((code, reason) => {
      open.delete(pair);
      void route.close({ code, reason });
    });
  });

  return {
    connections: () => connections,
    async cut() {
      isDown = true;
      for (const pair of [...open]) {
        open.delete(pair);
        await pair.server.close({ code: 1001, reason: 'cut' });
        await pair.page.close({ code: 1001, reason: 'cut' });
      }
    },
    restore() {
      isDown = false;
    },
  };
}

interface TwoPeopleFixtures {
  page: Page;
  browser: Browser;
  baseURL: string | undefined;
  ghostAccountEditor: { email: string; password: string; name: string };
}

test.describe('Ghost Admin - Editing a draft together', () => {
  test.use({ labs: { editorCardFields: true, editorCollaboration: true } });
  test.setTimeout(120_000);

  /** Runs a test with the owner in the test's page and an editor in a browser of their own. */
  async function withTwoPeople(
    { page, browser, baseURL, ghostAccountEditor }: TwoPeopleFixtures,
    run: (people: { owner: Collaborator; editor: Collaborator; editorPage: Page }) => Promise<void>,
  ) {
    await withIsolatedPage(browser, { baseURL }, async ({ page: editorPage }) => {
      const loginPage = new LoginPage(editorPage);
      await loginPage.goto();
      await loginPage.signIn(ghostAccountEditor.email, ghostAccountEditor.password);
      await expect(new SidebarPage(editorPage).sidebar).toBeVisible();
      await run({
        owner: new Collaborator(page),
        editor: new Collaborator(editorPage),
        editorPage,
      });
    });
  }

  const createDraft = (page: Page, title: string) =>
    createPostFactory(page.request).create({ title, status: 'draft', lexical: STORED });

  test('two people who open a draft at the same moment get its content once, and see each other type everywhere', async ({
    page,
    browser,
    baseURL,
    ghostAccountEditor,
  }) => {
    const draft = await createDraft(page, 'Edited together');

    await withTwoPeople(
      { page, browser, baseURL, ghostAccountEditor },
      async ({ owner, editor }) => {
        await Promise.all([owner.open(draft.id), editor.open(draft.id)]);

        // seeded once: two paragraphs and one of each card, for both
        for (const person of [owner, editor]) {
          await expect(person.paragraphs).toHaveCount(2);
          await expect(person.callout).toHaveCount(1);
          await expect(person.image).toHaveCount(1);
          await expect(person.header).toHaveCount(1);
          await expect(person.calloutText).toContainText('Stored callout.');
          await expect(person.caption).toContainText('Stored caption.');
          await expect(person.heading).toContainText('Stored heading.');
          // no hidden second editor: nothing compares this tab's body with a baseline
          await expect(person.page.getByTestId(editorSecondaryInstance)).toHaveCount(0);
        }

        // body text, both ways
        await owner.typeAtEndOf(owner.firstParagraph, ' Owner in the body.');
        await expect(editor.firstParagraph).toContainText('Owner in the body.');
        await editor.typeAtEndOf(editor.firstParagraph, ' Editor in the body.');
        await expect(owner.firstParagraph).toContainText('Editor in the body.');

        // text inside cards: a callout, an image's caption, a header card
        await editor.typeInCardField(editor.callout, editor.calloutText, ' Editor in the callout.');
        await expect(owner.calloutText).toContainText('Editor in the callout.');

        await owner.image.click();
        await owner.typeAtEndOf(owner.caption, ' Owner in the caption.');
        await expect(editor.caption).toContainText('Owner in the caption.');

        await editor.typeInCardField(editor.header, editor.heading, ' Editor in the heading.');
        await expect(owner.heading).toContainText('Editor in the heading.');

        // each sees the other's caret, with their name on it
        await expect(owner.page.getByText(ghostAccountEditor.name, { exact: true })).toBeVisible();

        // The database holds what both browsers show, in the stored format: each
        // card's text as HTML in the card's own property
        const { post, cards } = await savedPost(page, draft.id);
        expect(post.lexical).not.toContain('$slots');
        expect(cards.map((card) => card.type)).toEqual([
          'paragraph',
          'callout',
          'image',
          'header',
          'paragraph',
        ]);
        const savedBody = (cards[0].children ?? []).map((child) => child.text).join('');
        expect(savedBody).toBe(await owner.firstParagraph.innerText());
        expect(savedBody).toBe(await editor.firstParagraph.innerText());
        expect(savedBody).toContain('Owner in the body.');
        expect(savedBody).toContain('Editor in the body.');
        expect(cards[1].calloutText).toMatch(
          /^<p[^>]*>.*Stored callout\..*Editor in the callout\..*<\/p>$/,
        );
        expect(cards[2].caption).toContain('Owner in the caption.');
        expect(cards[2].caption).not.toMatch(/^<p/);
        expect(cards[3].header).toContain('Editor in the heading.');

        // and each tab says so
        await expect(owner.editor.postStatus).toContainText('Saved');
        await expect(editor.editor.postStatus).toContainText('Saved');
      },
    );
  });

  test('undo takes back only what the person undoing typed', async ({
    page,
    browser,
    baseURL,
    ghostAccountEditor,
  }) => {
    const draft = await createDraft(page, 'Undo together');

    await withTwoPeople(
      { page, browser, baseURL, ghostAccountEditor },
      async ({ owner, editor }) => {
        await Promise.all([owner.open(draft.id), editor.open(draft.id)]);

        await owner.typeAtEndOf(owner.firstParagraph, ' Owner words.');
        await expect(editor.firstParagraph).toContainText('Owner words.');
        await editor.typeInCardField(editor.callout, editor.calloutText, ' Editor words.');
        await expect(owner.calloutText).toContainText('Editor words.');
        await editor.typeAtEndOf(editor.firstParagraph, ' More from the editor.');
        await expect(owner.firstParagraph).toContainText('More from the editor.');

        // The owner undoes more times than they typed. Their words go; the
        // editor's stay, and so does the post they both opened.
        await owner.firstParagraph.click();
        for (let presses = 0; presses < 6; presses += 1) {
          await owner.page.keyboard.press('ControlOrMeta+z');
        }

        for (const person of [owner, editor]) {
          await expect(person.firstParagraph).not.toContainText('Owner words.');
          await expect(person.firstParagraph).toContainText('Stored paragraph.');
          await expect(person.firstParagraph).toContainText('More from the editor.');
          await expect(person.calloutText).toContainText('Stored callout. Editor words.');
        }
      },
    );
  });

  test('a dropped connection loses nothing either person typed while it was down', async ({
    page,
    browser,
    baseURL,
    ghostAccountEditor,
  }) => {
    const draft = await createDraft(page, 'Dropped together');

    await withTwoPeople(
      { page, browser, baseURL, ghostAccountEditor },
      async ({ owner, editor }) => {
        const ownerLink = await controlConnection(owner.page);
        const editorLink = await controlConnection(editor.page);
        await Promise.all([owner.open(draft.id), editor.open(draft.id)]);
        await owner.typeAtEndOf(owner.firstParagraph, ' Before the drop.');
        await expect(editor.firstParagraph).toContainText('Before the drop.');

        await Promise.all([ownerLink.cut(), editorLink.cut()]);
        await expect(owner.editor.postStatus).toContainText('Reconnecting');

        // each types while cut off, and neither sees the other
        await owner.typeAtEndOf(owner.firstParagraph, ' Owner offline.');
        await editor.typeInCardField(editor.callout, editor.calloutText, ' Editor offline.');
        await expect(owner.calloutText).not.toContainText('Editor offline.');
        await expect(editor.firstParagraph).not.toContainText('Owner offline.');

        ownerLink.restore();
        editorLink.restore();

        for (const person of [owner, editor]) {
          await expect(person.firstParagraph).toContainText('Owner offline.', { timeout: 30_000 });
          await expect(person.calloutText).toContainText('Editor offline.', { timeout: 30_000 });
          // the same room, so the content is there once
          await expect(person.paragraphs).toHaveCount(2);
          await expect(person.callout).toHaveCount(1);
        }
        // each came back on a new connection, with a ticket of its own
        expect(ownerLink.connections()).toBeGreaterThan(1);
        expect(editorLink.connections()).toBeGreaterThan(1);

        const { cards } = await savedPost(page, draft.id);
        expect((cards[0].children ?? []).map((child) => child.text).join('')).toContain(
          'Before the drop. Owner offline.',
        );
        expect(cards[1].calloutText).toContain('Editor offline.');
      },
    );
  });

  test('the shared document outlives everyone leaving, so coming back does not rebuild it', async ({
    page,
  }) => {
    const draft = await createDraft(page, 'Left and returned');
    const owner = new Collaborator(page);

    const firstTicket = page.waitForResponse((response) => response.url().includes(TICKETS));
    await owner.open(draft.id);
    const first = (await (await firstTicket).json()) as { collaboration: [{ room: string }] };

    await owner.typeAtEndOf(owner.firstParagraph, ' Typed before leaving.');
    await expect(owner.editor.postStatus).toContainText('Saved');
    await owner.editor.backButton.click();
    await expect(owner.editor.titleInput).toBeHidden();

    // the last socket has closed; the room waits
    const secondTicket = page.waitForResponse((response) => response.url().includes(TICKETS));
    await owner.open(draft.id);
    const second = (await (await secondTicket).json()) as { collaboration: [{ room: string }] };

    expect(second.collaboration[0].room).toBe(first.collaboration[0].room);
    await expect(owner.firstParagraph).toContainText('Stored paragraph. Typed before leaving.');
    await expect(owner.paragraphs).toHaveCount(2);
    await expect(owner.callout).toHaveCount(1);

    const { cards } = await savedPost(page, draft.id);
    expect((cards[0].children ?? []).map((child) => child.text).join('')).toBe(
      'Stored paragraph. Typed before leaving.',
    );
  });

  test('a title one person saves reaches the other, who can then save theirs without a conflict', async ({
    page,
    browser,
    baseURL,
    ghostAccountEditor,
  }) => {
    const draft = await createDraft(page, 'Titled together');

    await withTwoPeople(
      { page, browser, baseURL, ghostAccountEditor },
      async ({ owner, editor }) => {
        await Promise.all([owner.open(draft.id), editor.open(draft.id)]);
        await owner.typeAtEndOf(owner.firstParagraph, ' Typed first.');
        await expect(editor.firstParagraph).toContainText('Typed first.');

        // the title is not part of the shared document: it is saved through the posts API
        await owner.editor.titleInput.fill('Titled by the owner');
        await owner.firstParagraph.click();
        await expect(editor.editor.titleInput).toHaveValue('Titled by the owner', {
          timeout: 30_000,
        });

        // the editor's tab now holds the version that save made, so its own save lands
        await editor.editor.titleInput.fill('Titled by the editor');
        await editor.firstParagraph.click();
        await expect(owner.editor.titleInput).toHaveValue('Titled by the editor', {
          timeout: 30_000,
        });
        for (const person of [owner, editor]) {
          await expect(person.editor.conflictBanner).toBeHidden();
          await expect(person.firstParagraph).toContainText('Stored paragraph. Typed first.');
        }
      },
    );
  });

  test('publishing ends the room: the stored post has what was typed, and the other tab becomes the ordinary editor', async ({
    page,
    browser,
    baseURL,
    ghostAccountEditor,
  }) => {
    const draft = await createDraft(page, 'Published together');

    await withTwoPeople(
      { page, browser, baseURL, ghostAccountEditor },
      async ({ owner, editor }) => {
        await Promise.all([owner.open(draft.id), editor.open(draft.id)]);
        await editor.typeAtEndOf(editor.firstParagraph, ' Typed just before publishing.');
        await expect(owner.firstParagraph).toContainText('Typed just before publishing.');

        await owner.editor.publishFlow.open();
        await owner.editor.publishFlow.confirm();

        await expect
          .poll(async () => (await readPost(page, draft.id)).status, { timeout: 30_000 })
          .toBe('published');
        const published = await readPost(page, draft.id);
        expect(published.lexical).toContain('Typed just before publishing.');

        // The other tab loads the published post and edits it as a published post
        // always was: by one tab, with a baseline to compare its body with.
        // the owner's tab has moved on to the posts list
        await expect(editor.page.getByTestId(editorSecondaryInstance)).toHaveCount(1, {
          timeout: 30_000,
        });
        await expect(editor.firstParagraph).toContainText('Typed just before publishing.');
      },
    );
  });

  test('a published post opens as it always has', async ({ page }) => {
    const published = await createPostFactory(page.request).create({
      title: 'Already published',
      status: 'published',
      lexical: STORED,
    });
    let ticketRequests = 0;
    page.on('request', (request) => {
      if (request.url().includes(TICKETS)) {
        ticketRequests += 1;
      }
    });

    const owner = new Collaborator(page);
    await owner.open(published.id);

    // the hidden second editor is today's change detection, which a room replaces
    await expect(page.getByTestId(editorSecondaryInstance)).toHaveCount(1);
    expect(ticketRequests).toBe(0);
    const refused = await page.request.post(TICKETS, {
      data: { collaboration: [{ post_id: published.id, format: 'any' }] },
    });
    expect(refused.status()).toBe(409);
  });

  test('an editor that is not in the room cannot write over it: the room ends and everyone follows the stored post', async ({
    page,
    browser,
    baseURL,
    ghostAccountEditor,
  }) => {
    const draft = await createDraft(page, 'Written from outside');

    await withTwoPeople(
      { page, browser, baseURL, ghostAccountEditor },
      async ({ owner, editor }) => {
        await Promise.all([owner.open(draft.id), editor.open(draft.id)]);
        await owner.typeAtEndOf(owner.firstParagraph, ' In the room.');
        await expect(editor.firstParagraph).toContainText('In the room.');
        const { post } = await savedPost(page, draft.id);

        // an editor with a different document format is turned away at the door
        const mismatched = await page.request.post(TICKETS, {
          data: { collaboration: [{ post_id: draft.id, format: 'another-format' }] },
        });
        expect(mismatched.status()).toBe(409);

        // An Admin without the flag saves the whole body through the posts API,
        // as today's editor does
        const outside = await page.request.put(`/ghost/api/admin/posts/${draft.id}/`, {
          data: {
            posts: [
              {
                lexical: body(paragraph('Saved by an editor outside the room.')),
                updated_at: post.updated_at,
              },
            ],
          },
        });
        expect(outside.status()).toBe(200);

        // the room ends, and both browsers load the post again into a new one
        for (const person of [owner, editor]) {
          await expect(person.firstParagraph).toContainText(
            'Saved by an editor outside the room.',
            {
              timeout: 30_000,
            },
          );
          await expect(person.paragraphs).toHaveCount(1);
          await expect(person.callout).toHaveCount(0);
        }

        // and they are together again in it
        await editor.typeAtEndOf(editor.firstParagraph, ' Together again.');
        await expect(owner.firstParagraph).toContainText('Together again.');
      },
    );
  });
});
