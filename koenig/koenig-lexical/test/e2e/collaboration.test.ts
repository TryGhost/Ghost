import {E2E_PORT} from '../../playwright.config';
import {expect, test} from '@playwright/test';
import type {Locator, Page} from '@playwright/test';

// Two or three Koenig editors on the demo's collaboration page, joined by an
// in-memory network. Each client is a complete KoenigComposer with
// `enableMultiplayer`, so these run the editor a host would run.
//
// The clients share one browser page, so only one has the keyboard at a time.
// Edits are made concurrent by taking a client offline while the other types.

type ClientName = 'A' | 'B' | 'C';

// Yjs's undo manager merges edits made within 500ms of each other into one
// undo step. A writer who pauses between edits gets separate steps.
const UNDO_STEP_PAUSE = 700;

const IS_MAC = process.platform === 'darwin';
const UNDO = IS_MAC ? 'Meta+z' : 'Control+z';
const REDO = IS_MAC ? 'Meta+Shift+z' : 'Control+Shift+z';

const text = (value: string) => ({detail: 0, format: 0, mode: 'normal', style: '', text: value, type: 'extended-text', version: 1});
const paragraph = (value: string) => ({children: value ? [text(value)] : [], direction: null, format: '', indent: 0, type: 'paragraph', version: 1});
const calloutCard = (html: string) => ({type: 'callout', version: 1, calloutText: html, calloutEmoji: '💡', backgroundColor: 'blue'});
const toggleCard = (heading: string, content: string) => ({type: 'toggle', version: 1, heading, content});
const imageCard = (caption = '') => ({type: 'image', version: 1, src: `http://localhost:${E2E_PORT}/Koenig-editor-1.png`, width: 600, height: 400, title: '', alt: '', caption, cardWidth: 'regular', href: ''});
// a header as wide as the text, so that it stays inside its client's half of the page
const headerCard = (header: string, subheader: string) => ({type: 'header', version: 2, layout: 'regular', header, subheader});
const emailCard = (html: string) => ({type: 'email', version: 1, html});
const documentOf = (children: unknown[]) => JSON.stringify({root: {children, direction: null, format: '', indent: 0, type: 'root', version: 1}});

interface SavedNode {
    type: string;
    children?: Array<{text?: string}>;
    [property: string]: unknown;
}

class Client {
    readonly page: Page;
    readonly name: ClientName;
    readonly root: Locator;

    constructor(page: Page, name: ClientName) {
        this.page = page;
        this.name = name;
        this.root = page.locator(`[data-collaboration-client="${name}"]`);
    }

    get body(): Locator {
        return this.root.locator('[data-kg="editor"] > [data-lexical-editor]').first();
    }

    get paragraphs(): Locator {
        return this.body.locator('> p');
    }

    card(type: string, nth = 0): Locator {
        return this.root.locator(`[data-kg-card="${type}"]`).nth(nth);
    }

    // The page's editors keep card fields in slots of the main document,
    // which is what collaboration needs
    calloutText(nth = 0): Locator {
        return this.card('callout', nth).locator('[data-lexical-slot="calloutText"]');
    }

    toggleField(which: 'heading' | 'content', nth = 0): Locator {
        return this.card('toggle', nth).locator(`[data-lexical-slot="${which}"]`);
    }

    // one of a card's fields, by the name of the property it is saved in
    field(type: string, name: string, nth = 0): Locator {
        return this.card(type, nth).locator(`[data-lexical-slot="${name}"]`);
    }

    // a card's caption, which is in the page only while the card shows it
    caption(type: string, nth = 0): Locator {
        return this.card(type, nth).locator('figcaption [data-lexical-slot="caption"]');
    }

    // puts the caret at the end of a body paragraph
    async clickParagraph(nth: number): Promise<void> {
        await this.paragraphs.nth(nth).click();
        await this.page.keyboard.press(IS_MAC ? 'Meta+ArrowRight' : 'End');
    }

    async insertCard(cardName: string): Promise<void> {
        await this.page.keyboard.type(`/${cardName}`);
        await expect(this.page.locator(`[data-kg-card-menu-item="${cardName}" i][data-kg-cardmenu-selected="true"]`)).toBeVisible();
        await this.page.keyboard.press('Enter');
        await expect(this.card(cardName)).toBeVisible();
    }

    // puts the caret at the end of a callout's text, as a writer does: a click
    // selects the card and a second click edits it
    async editCallout(nth = 0): Promise<void> {
        const card = this.card('callout', nth);
        if (await card.getAttribute('data-kg-card-selected') !== 'true') {
            await card.click();
            await expect(card).toHaveAttribute('data-kg-card-selected', 'true');
        }
        if (await card.getAttribute('data-kg-card-editing') !== 'true') {
            await card.click();
        }
        await expect(card).toHaveAttribute('data-kg-card-editing', 'true');
        // a card stays in edit mode when the keyboard goes to another client,
        // as it does when a writer clicks outside the editor; a click in the
        // text brings the caret back
        if (!await this.calloutText(nth).evaluate(element => element === document.activeElement)) {
            await this.calloutText(nth).click();
            await this.page.keyboard.press(IS_MAC ? 'Meta+ArrowRight' : 'End');
        }
        await expect(this.calloutText(nth)).toBeFocused();
    }

    // selects a callout as a whole, leaving edit mode if it is being edited
    async selectCallout(nth = 0): Promise<void> {
        const card = this.card('callout', nth);
        await card.click();
        await expect(card).toHaveAttribute('data-kg-card-selected', 'true');
        if (await card.getAttribute('data-kg-card-editing') === 'true') {
            await this.page.keyboard.press('Escape');
        }
        await expect(card).toHaveAttribute('data-kg-card-editing', 'false');
    }

    async editToggleHeading(nth = 0): Promise<void> {
        const card = this.card('toggle', nth);
        if (await card.getAttribute('data-kg-card-selected') !== 'true') {
            await card.click();
            await expect(card).toHaveAttribute('data-kg-card-selected', 'true');
        }
        if (await card.getAttribute('data-kg-card-editing') !== 'true') {
            await card.click();
        }
        await expect(card).toHaveAttribute('data-kg-card-editing', 'true');
        await this.toggleField('heading', nth).click();
        await expect(this.toggleField('heading', nth)).toBeFocused();
    }

    // puts the caret at the end of one of a card's fields, as a writer does: a
    // click selects the card, a second click edits it, and a click in the
    // field puts the caret there
    async editField(type: string, name: string, nth = 0): Promise<void> {
        const card = this.card(type, nth);
        if (await card.getAttribute('data-kg-card-selected') !== 'true') {
            await card.click();
            await expect(card).toHaveAttribute('data-kg-card-selected', 'true');
        }
        if (await card.getAttribute('data-kg-card-editing') !== 'true') {
            await card.click();
        }
        await expect(card).toHaveAttribute('data-kg-card-editing', 'true');
        await this.field(type, name, nth).click();
        await this.page.keyboard.press(IS_MAC ? 'Meta+ArrowRight' : 'End');
        await expect(this.field(type, name, nth)).toBeFocused();
    }

    async setOnline(online: boolean): Promise<void> {
        await this.page.evaluate(([name, isOnline]) => {
            window.__collaboration!.clients[name as string].link.setOnline(isOnline as boolean);
        }, [this.name, online]);
    }

    // the document as the host last received it from `onChange`
    async saved(): Promise<SavedNode[]> {
        return this.page.evaluate(name => (window.__collaboration!.clients[name].saved as {root: {children: SavedNode[]}}).root.children, this.name);
    }

    async savedCards(type: string): Promise<SavedNode[]> {
        return (await this.saved()).filter(node => node.type === type);
    }

    async savedCallouts(): Promise<SavedNode[]> {
        return this.savedCards('callout');
    }

    // what this client tells the others about its caret
    async awareness(): Promise<{focusing: boolean; hasCaret: boolean}> {
        return this.page.evaluate((name) => {
            const [provider] = window.__collaboration!.clients[name].link.providers;
            const state = provider.awareness.getLocalState();
            return {focusing: state?.focusing === true, hasCaret: state?.anchorPos !== null && state?.focusPos !== null};
        }, this.name);
    }

    async stats(): Promise<{docs: number; providersCreated: number; providers: number}> {
        return this.page.evaluate((name) => {
            const client = window.__collaboration!.clients[name];
            return {docs: client.yjsDocMap!.size, providersCreated: client.link.providersCreated, providers: client.link.providers.size};
        }, this.name);
    }
}

class Collaboration {
    readonly page: Page;
    readonly errors: string[] = [];

    constructor(page: Page) {
        this.page = page;
        page.on('pageerror', error => this.errors.push(error.message));
        page.on('console', (message) => {
            if (message.type() === 'error') {
                this.errors.push(message.text());
            }
        });
    }

    client(name: ClientName): Client {
        return new Client(this.page, name);
    }

    // Opens the page with A, then adds B once A has put the document into the
    // room. `together` starts both at once instead, as two writers opening a
    // post at the same moment would.
    async open({content, together = false}: {content?: string; together?: boolean} = {}): Promise<void> {
        const query = new URLSearchParams({clients: together ? '2' : '1', latency: '15'});
        if (content) {
            query.set('content', content);
        }
        // a full load each time: every test starts with an empty network
        await this.page.goto('about:blank');
        await this.page.goto(`http://localhost:${E2E_PORT}/#/collaboration?${query}`);
        await expect(this.client('A').body.locator('> *').first()).toBeVisible();
        await this.settle();
        if (!together) {
            await this.addClient('B');
        }
        await expect(this.client('B').body.locator('> *').first()).toBeVisible();
    }

    async addClient(name: ClientName): Promise<Client> {
        await this.page.getByTestId('add-client').click();
        const client = this.client(name);
        await expect(client.body).toBeVisible();
        await this.settle();
        return client;
    }

    // waits until the network has been quiet for a while: every message has
    // been delivered and nothing new was sent in response
    async settle(): Promise<void> {
        let quietSince: number | null = null;
        await expect.poll(async () => {
            const idle = await this.page.evaluate(() => window.__collaboration?.network.idle ?? false);
            if (!idle) {
                quietSince = null;
                return false;
            }
            quietSince ??= Date.now();
            return Date.now() - quietSince >= 250;
        }, {intervals: [50], timeout: 15_000}).toBe(true);
    }

    async rooms(): Promise<string[]> {
        return this.page.evaluate(() => window.__collaboration!.network.roomIds);
    }

    async type(value: string): Promise<void> {
        await this.page.keyboard.type(value, {delay: 15});
    }

    async pause(): Promise<void> {
        await this.page.waitForTimeout(UNDO_STEP_PAUSE);
    }
}

// errors Lexical or React report while a test runs fail it, apart from the
// warnings Koenig's node classes cause at startup
function expectNoErrors(collaboration: Collaboration) {
    expect(collaboration.errors.filter(error => !/must implement|should implement|Warning:/.test(error))).toEqual([]);
}

test.describe('Collaboration', () => {
    test.describe.configure({timeout: 30_000});

    let collaboration: Collaboration;
    let a: Client;
    let b: Client;

    test.beforeEach(async ({page}) => {
        await page.setViewportSize({width: 1400, height: 1000});
        collaboration = new Collaboration(page);
        a = collaboration.client('A');
        b = collaboration.client('B');
    });

    test.describe('callout text, a card field', () => {
        // A makes a callout holding "hello" and both clients have it
        async function openWithCallout() {
            await collaboration.open();
            await a.clickParagraph(0);
            await a.insertCard('callout');
            await collaboration.type('hello');
            await collaboration.settle();
            await expect(b.calloutText()).toHaveText('hello');
        }

        test('text typed in a callout by A appears for B, and B\'s for A', async () => {
            await openWithCallout();

            await b.editCallout();
            await collaboration.type(' from B');
            await collaboration.settle();

            await expect(a.calloutText()).toHaveText('hello from B');
            await expect(b.calloutText()).toHaveText('hello from B');
            expectNoErrors(collaboration);
        });

        test('typing by A and B in the same callout at once merges', async () => {
            await openWithCallout();

            await b.setOnline(false);
            await a.editCallout();
            await collaboration.type(' AAA');
            await b.editCallout();
            await collaboration.type(' BBB');
            await expect(a.calloutText()).toHaveText('hello AAA');
            await expect(b.calloutText()).toHaveText('hello BBB');

            await b.setOnline(true);
            await collaboration.settle();

            const merged = await a.calloutText().textContent();
            expect(merged).toContain('AAA');
            expect(merged).toContain('BBB');
            await expect(b.calloutText()).toHaveText(merged!);
            expectNoErrors(collaboration);
        });

        test('undo removes A\'s typing in the body and the callout in the order it was typed', async () => {
            await collaboration.open();
            await a.clickParagraph(0);
            await collaboration.type('one');
            await collaboration.page.keyboard.press('Enter');
            await a.insertCard('callout');
            await collaboration.pause();
            await collaboration.type('two');
            await collaboration.pause();
            await a.clickParagraph(0);
            await collaboration.pause();
            await collaboration.type('three');
            await collaboration.pause();
            await collaboration.settle();
            await expect(b.paragraphs.first()).toHaveText('onethree');
            await expect(b.calloutText()).toHaveText('two');

            await collaboration.page.keyboard.press(UNDO);
            await collaboration.settle();
            await expect(a.paragraphs.first()).toHaveText('one');
            await expect(a.calloutText()).toHaveText('two');
            await expect(b.paragraphs.first()).toHaveText('one');

            await collaboration.page.keyboard.press(UNDO);
            await collaboration.settle();
            await expect(a.calloutText()).toHaveText('');
            await expect(a.paragraphs.first()).toHaveText('one');
            await expect(b.calloutText()).toHaveText('');

            await collaboration.page.keyboard.press(REDO);
            await collaboration.page.keyboard.press(REDO);
            await collaboration.settle();
            await expect(b.paragraphs.first()).toHaveText('onethree');
            await expect(b.calloutText()).toHaveText('two');
            expectNoErrors(collaboration);
        });

        test('A\'s undo leaves the text B typed, in the body and in the callout', async () => {
            await openWithCallout();
            await collaboration.pause();

            // A adds to the callout, then B adds to the body and to the callout
            await a.editCallout();
            await collaboration.type(' mine');
            await collaboration.settle();
            await b.clickParagraph(0);
            await collaboration.type('B body');
            await b.editCallout();
            await collaboration.page.keyboard.press(IS_MAC ? 'Meta+ArrowLeft' : 'Home');
            await collaboration.type('B: ');
            await collaboration.settle();
            await expect(a.calloutText()).toHaveText('B: hello mine');

            await a.editCallout();
            await collaboration.page.keyboard.press(UNDO);
            await collaboration.settle();

            await expect(a.calloutText()).toHaveText('B: hello');
            await expect(b.calloutText()).toHaveText('B: hello');
            await expect(b.paragraphs.first()).toHaveText('B body');
            expectNoErrors(collaboration);
        });

        test('a client that joins later sees the callout\'s text and can edit it', async () => {
            await openWithCallout();

            const c = await collaboration.addClient('C');
            await expect(c.calloutText()).toHaveText('hello');

            await c.editCallout();
            await collaboration.type(' from C');
            await collaboration.settle();
            await expect(a.calloutText()).toHaveText('hello from C');
            expectNoErrors(collaboration);
        });

        test('a document with several callouts has one Y.Doc and one provider per client', async () => {
            await collaboration.open();
            await a.clickParagraph(0);
            for (const value of ['first', 'second', 'third']) {
                await a.insertCard('callout');
                await collaboration.type(value);
                await collaboration.page.keyboard.press('Enter');
            }
            await collaboration.settle();
            await expect(b.root.locator('[data-kg-card="callout"]')).toHaveCount(3);
            await expect(b.calloutText(2)).toHaveText('third');

            expect(await a.stats()).toEqual({docs: 1, providersCreated: 1, providers: 1});
            expect(await b.stats()).toEqual({docs: 1, providersCreated: 1, providers: 1});
            expect(await collaboration.rooms()).toEqual(['main']);
            expectNoErrors(collaboration);
        });

        test('both clients hand their host the callout\'s current text as flat JSON', async () => {
            await openWithCallout();
            await b.editCallout();
            await collaboration.type(' and B');
            await collaboration.page.keyboard.press(`${IS_MAC ? 'Meta' : 'Control'}+b`);
            await collaboration.type('bold');
            await collaboration.settle();
            // A's host is told of a change that came from B
            await expect.poll(async () => (await a.savedCallouts())[0]?.calloutText).toContain('bold');

            const [savedByA] = await a.savedCallouts();
            const [savedByB] = await b.savedCallouts();
            expect(savedByA.calloutText).toBe('<p dir="ltr"><span style="white-space: pre-wrap;">hello and B</span><b><strong style="white-space: pre-wrap;">bold</strong></b></p>');
            expect(Object.keys(savedByA).sort()).toEqual(['backgroundColor', 'calloutEmoji', 'calloutText', 'type', 'version', 'visibility']);
            expect(savedByB).toEqual(savedByA);
            expect(JSON.stringify(await a.saved())).not.toContain('$slots');
            expectNoErrors(collaboration);
        });

        test('a saved post that every client is given is loaded once', async () => {
            const stored = '<p dir="ltr"><span style="white-space: pre-wrap;">Stored </span><b><strong style="white-space: pre-wrap;">text</strong></b></p>';
            await collaboration.open({content: documentOf([paragraph('Body'), calloutCard(stored), paragraph('')])});

            for (const client of [a, b]) {
                await expect(client.root.locator('[data-kg-card="callout"]')).toHaveCount(1);
                await expect(client.calloutText()).toHaveText('Stored text');
                await expect(client.paragraphs).toHaveText(['Body', '']);
            }
            const c = await collaboration.addClient('C');
            await expect(c.root.locator('[data-kg-card="callout"]')).toHaveCount(1);
            await expect(c.calloutText()).toHaveText('Stored text');

            await b.editCallout();
            await collaboration.type('!');
            await collaboration.settle();
            await expect(a.calloutText()).toHaveText('Stored text!');
            await expect.poll(async () => (await a.savedCallouts())[0]?.calloutText).toBe(stored.replace('text</strong></b>', 'text</strong></b><span style="white-space: pre-wrap;">!</span>'));
            expectNoErrors(collaboration);
        });

        // Koenig mounts the collaboration plugin with `shouldBootstrap` on every
        // client, so each client that finds the room empty puts the post in.
        test('two clients that open a saved post at the same moment load it once', async () => {
            test.fail(true, 'Both clients seed the document. Not about card fields: the body is doubled too.');
            await collaboration.open({together: true, content: documentOf([paragraph('Body'), calloutCard('<p><span>Stored</span></p>')])});
            await collaboration.settle();

            await expect(a.paragraphs.filter({hasText: 'Body'})).toHaveCount(1);
            await expect(a.root.locator('[data-kg-card="callout"]')).toHaveCount(1);
        });

        test('one client editing a callout does not put the other client\'s card in edit mode', async () => {
            await openWithCallout();
            await b.clickParagraph(0);
            await collaboration.type('B body');

            await a.editCallout();
            await collaboration.type(' more');
            await collaboration.settle();

            await expect(a.card('callout')).toHaveAttribute('data-kg-card-editing', 'true');
            await expect(b.card('callout')).toHaveAttribute('data-kg-card-editing', 'false');
            await expect(b.card('callout')).toHaveAttribute('data-kg-card-selected', 'false');
            await expect(b.calloutText()).toHaveAttribute('contenteditable', 'false');
            await expect(b.calloutText()).toHaveText('hello more');
            expectNoErrors(collaboration);
        });

        test('a callout one client deletes while the other types in it is gone for both', async () => {
            await openWithCallout();

            await b.setOnline(false);
            await b.editCallout();
            await collaboration.type(' typed offline');
            await a.selectCallout();
            await collaboration.page.keyboard.press('Backspace');
            await expect(a.root.locator('[data-kg-card="callout"]')).toHaveCount(0);

            await b.setOnline(true);
            await collaboration.settle();

            await expect(a.root.locator('[data-kg-card="callout"]')).toHaveCount(0);
            await expect(b.root.locator('[data-kg-card="callout"]')).toHaveCount(0);
            expectNoErrors(collaboration);
        });

        // Lexical takes the caret moving into a card field for the editor
        // losing focus (facebook/lexical#10070), and other clients stop drawing
        // a caret that is not focused. The CardFieldPlugin corrects that.
        test('a caret in a callout is published to the other clients as focused', async () => {
            await openWithCallout();
            await a.editCallout();
            await collaboration.type('!');
            await collaboration.settle();

            expect(await a.awareness()).toEqual({focusing: true, hasCaret: true});

            await b.clickParagraph(0);
            await expect.poll(async () => (await a.awareness()).focusing).toBe(false);
        });

        test('undo straight after a saved post is loaded leaves the post as it was', async () => {
            await collaboration.open({content: documentOf([paragraph('Body'), calloutCard('<p><span>Stored</span></p>'), paragraph('')])});
            await a.clickParagraph(0);
            await collaboration.page.keyboard.press(UNDO);
            await collaboration.settle();

            for (const client of [a, b]) {
                await expect(client.paragraphs.first()).toHaveText('Body');
                await expect(client.calloutText()).toHaveText('Stored');
            }
            expectNoErrors(collaboration);
        });
    });

    // A card with two fields, one of them several paragraphs. With nested
    // editors each field was a Y.Doc with a provider and an undo stack of its
    // own, the heading's text never reached B, and the second undo below
    // removed the card.
    test.describe('toggle heading and content', () => {
        async function openWithToggle() {
            await collaboration.open();
            await a.clickParagraph(0);
            await a.insertCard('toggle');
            await collaboration.type('heading');
            await collaboration.settle();
        }

        test('text typed in a toggle heading by A appears for B', async () => {
            await openWithToggle();

            await expect(b.card('toggle')).toBeVisible();
            await expect(b.toggleField('heading')).toHaveText('heading');
        });

        test('paragraphs and a list typed in a toggle\'s content by A appear for B, and both save the same card', async () => {
            await openWithToggle();
            await collaboration.page.keyboard.press('Enter');
            await collaboration.type('First');
            await collaboration.page.keyboard.press('Enter');
            await collaboration.type('- item');
            await collaboration.settle();

            await expect(b.toggleField('content').locator('p')).toHaveText('First');
            await expect(b.toggleField('content').locator('ul > li')).toHaveText('item');
            const saved = await Promise.all([a, b].map(client => client.savedCards('toggle')));
            expect(saved[0][0].content).toMatch(/<p.*First.*<\/p><ul.*<li.*item.*<\/li><\/ul>/);
            expect(saved[1]).toEqual(saved[0]);
        });

        test('a toggle card adds no Y.Doc and no provider', async () => {
            await openWithToggle();

            expect(await a.stats()).toEqual({docs: 1, providersCreated: 1, providers: 1});
            expect(await collaboration.rooms()).toHaveLength(1);
        });

        test('undo removes A\'s typing in the body and the toggle heading in the order it was typed', async () => {
            await collaboration.open();
            await a.clickParagraph(0);
            await collaboration.type('one');
            await collaboration.page.keyboard.press('Enter');
            await a.insertCard('toggle');
            await collaboration.pause();
            await collaboration.type('two');
            await collaboration.pause();
            await a.clickParagraph(0);
            await collaboration.pause();
            await collaboration.type('three');
            await collaboration.pause();

            await collaboration.page.keyboard.press(UNDO);
            await expect(a.paragraphs.first()).toHaveText('one');
            await collaboration.page.keyboard.press(UNDO);
            await collaboration.settle();

            // the second undo should remove "two" from the heading and leave "one"
            await expect(a.toggleField('heading')).toHaveText('');
            await expect(a.paragraphs.first()).toHaveText('one');
        });
    });

    // A caption is hidden while it is empty and its card isn't selected. The
    // earlier prototype found that with nested editors a caption typed by one
    // writer never loaded for another who hadn't selected the card: a nested
    // editor joins its own room only when it is rendered. A caption in a slot
    // is part of the document whether or not it is shown.
    test.describe('image caption', () => {
        async function openWithImage(caption = '') {
            await collaboration.open({content: documentOf([paragraph('Body'), imageCard(caption), paragraph('')])});
            for (const client of [a, b]) {
                await expect(client.card('image').locator('img')).toBeVisible();
            }
        }

        // selects the image with a click on the picture, which leaves the caption alone
        async function selectImage(client: Client) {
            await client.card('image').locator('img').click();
            await expect(client.card('image')).toHaveAttribute('data-kg-card-selected', 'true');
        }

        test('a caption A types appears for B, who never selected the card, and is in what B saves', async () => {
            await openWithImage();
            await expect(b.card('image').locator('figcaption')).toHaveCount(0);

            await selectImage(a);
            await collaboration.type('A **bold** caption');
            await collaboration.settle();

            await expect(b.card('image')).toHaveAttribute('data-kg-card-selected', 'false');
            await expect(b.caption('image')).toHaveText('A bold caption');
            await expect(b.caption('image').locator('strong')).toHaveText('bold');
            const saved = await Promise.all([a, b].map(client => client.savedCards('image')));
            expect(saved[1][0].caption).toMatch(/A .*<strong[^>]*>bold<\/strong>.* caption/);
            expect(saved[1]).toEqual(saved[0]);
            expect(JSON.stringify(saved[1])).not.toContain('$slots');
            expectNoErrors(collaboration);
        });

        test('a caption A empties is hidden again for B, and a client that joins later has no caption', async () => {
            await openWithImage('Old');
            await expect(b.caption('image')).toHaveText('Old');

            await a.caption('image').click();
            await collaboration.page.keyboard.press(IS_MAC ? 'Meta+a' : 'Control+a');
            await collaboration.page.keyboard.press('Backspace');
            await collaboration.settle();

            await expect(b.card('image').locator('figcaption')).toHaveCount(0);
            expect((await b.savedCards('image'))[0].caption).toBe('');

            const c = await collaboration.addClient('C');
            await expect(c.card('image').locator('img')).toBeVisible();
            await expect(c.card('image').locator('figcaption')).toHaveCount(0);
            expectNoErrors(collaboration);
        });

        test('a client that joins later sees the caption and can add to it', async () => {
            await openWithImage();
            await selectImage(a);
            await collaboration.type('Caption');
            await collaboration.settle();

            const c = await collaboration.addClient('C');
            await expect(c.caption('image')).toHaveText('Caption');

            await c.caption('image').click();
            await collaboration.page.keyboard.press(IS_MAC ? 'Meta+ArrowRight' : 'End');
            await collaboration.type(' more');
            await collaboration.settle();
            for (const client of [a, b]) {
                await expect(client.caption('image')).toHaveText('Caption more');
            }
            expect((await a.savedCards('image'))[0].caption).toContain('Caption more');
        });

        test('captions A and B type at the same moment merge', async () => {
            await openWithImage('Shared');
            await b.setOnline(false);
            await a.caption('image').click();
            await collaboration.page.keyboard.press(IS_MAC ? 'Meta+ArrowRight' : 'End');
            await collaboration.type(' fromA');
            await b.caption('image').click();
            await collaboration.page.keyboard.press(IS_MAC ? 'Meta+ArrowLeft' : 'Home');
            await collaboration.type('fromB ');
            await b.setOnline(true);
            await collaboration.settle();

            for (const client of [a, b]) {
                await expect(client.caption('image')).toHaveText('fromB Shared fromA');
            }
            expect(await b.savedCards('image')).toEqual(await a.savedCards('image'));
        });

        test('an image with a caption adds no Y.Doc and no provider', async () => {
            await openWithImage('Caption');
            await selectImage(a);
            await collaboration.type('!');
            await collaboration.settle();

            expect(await a.stats()).toEqual({docs: 1, providersCreated: 1, providers: 1});
            expect(await collaboration.rooms()).toHaveLength(1);
        });

        test('A typing a caption does not select B\'s card or move B\'s caret', async () => {
            await openWithImage();
            await b.clickParagraph(0);
            await selectImage(a);
            await collaboration.type('Caption');
            await collaboration.settle();
            await expect(b.card('image')).toHaveAttribute('data-kg-card-selected', 'false');

            // B's keyboard is still in the body
            await b.clickParagraph(0);
            await collaboration.type('!');
            await collaboration.settle();
            await expect(a.paragraphs.first()).toHaveText('Body!');
            await expect(a.caption('image')).toHaveText('Caption');
        });
    });

    // A card with two fields. Each is a slot of the one card node, so two
    // writers in different fields of a card edit different parts of the
    // document.
    test.describe('header card heading and subheading', () => {
        const heading = (client: Client) => client.field('header', 'header');
        const subheading = (client: Client) => client.field('header', 'subheader');

        async function openWithHeader() {
            await collaboration.open({content: documentOf([paragraph('Body'), headerCard('Heading', 'Sub'), paragraph('')])});
            for (const client of [a, b]) {
                await expect(heading(client)).toHaveText('Heading');
                await expect(subheading(client)).toHaveText('Sub');
            }
        }

        test('text typed in the heading and the subheading by A appears for B, and B\'s for A', async () => {
            await openWithHeader();

            await a.editField('header', 'header');
            await collaboration.type(' one');
            await a.editField('header', 'subheader');
            await collaboration.type(' two');
            await collaboration.settle();
            await expect(heading(b)).toHaveText('Heading one');
            await expect(subheading(b)).toHaveText('Sub two');

            await b.editField('header', 'subheader');
            await collaboration.type(' three');
            await collaboration.settle();
            await expect(subheading(a)).toHaveText('Sub two three');

            const saved = await Promise.all([a, b].map(client => client.savedCards('header')));
            expect(saved[0][0].header).toMatch(/^<span[^>]*>Heading one<\/span>$/);
            expect(saved[0][0].subheader).toMatch(/^<span[^>]*>Sub two three<\/span>$/);
            expect(saved[0][0]).not.toHaveProperty('$slots');
            expect(saved[1]).toEqual(saved[0]);
            expectNoErrors(collaboration);
        });

        test('typing by A and B in the heading at once merges', async () => {
            await openWithHeader();

            await b.setOnline(false);
            await a.editField('header', 'header');
            await collaboration.type(' AAA');
            await b.editField('header', 'header');
            await collaboration.type(' BBB');
            await expect(heading(a)).toHaveText('Heading AAA');
            await expect(heading(b)).toHaveText('Heading BBB');

            await b.setOnline(true);
            await collaboration.settle();

            const merged = await heading(a).textContent();
            expect(merged).toContain('AAA');
            expect(merged).toContain('BBB');
            await expect(heading(b)).toHaveText(merged!);
            expectNoErrors(collaboration);
        });

        test('A typing in the heading while B types in the subheading keeps both', async () => {
            await openWithHeader();

            await b.setOnline(false);
            await a.editField('header', 'header');
            await collaboration.type(' AAA');
            await b.editField('header', 'subheader');
            await collaboration.type(' BBB');
            await b.setOnline(true);
            await collaboration.settle();

            for (const client of [a, b]) {
                await expect(heading(client)).toHaveText('Heading AAA');
                await expect(subheading(client)).toHaveText('Sub BBB');
            }
            const saved = await Promise.all([a, b].map(client => client.savedCards('header')));
            expect(saved[0][0].header).toContain('Heading AAA');
            expect(saved[0][0].subheader).toContain('Sub BBB');
            expect(saved[1]).toEqual(saved[0]);
            expectNoErrors(collaboration);
        });

        test('undo removes A\'s typing in the body, the heading and the subheading in the order it was typed', async () => {
            await openWithHeader();
            await a.clickParagraph(0);
            await collaboration.type(' one');
            await collaboration.pause();
            await a.editField('header', 'header');
            await collaboration.type(' two');
            await collaboration.pause();
            await a.editField('header', 'subheader');
            await collaboration.type(' three');
            await collaboration.pause();
            await collaboration.settle();
            await expect(subheading(b)).toHaveText('Sub three');

            await collaboration.page.keyboard.press(UNDO);
            await collaboration.settle();
            await expect(subheading(b)).toHaveText('Sub');
            await expect(heading(b)).toHaveText('Heading two');

            await collaboration.page.keyboard.press(UNDO);
            await collaboration.settle();
            await expect(heading(b)).toHaveText('Heading');
            await expect(b.paragraphs.first()).toHaveText('Body one');

            await collaboration.page.keyboard.press(UNDO);
            await collaboration.settle();
            await expect(b.paragraphs.first()).toHaveText('Body');
            await expect(a.card('header')).toBeVisible();
            expectNoErrors(collaboration);
        });

        test('a client that joins later sees both fields and can edit them', async () => {
            await openWithHeader();
            await a.editField('header', 'subheader');
            await collaboration.type(' more');
            await collaboration.settle();

            const c = await collaboration.addClient('C');
            await expect(heading(c)).toHaveText('Heading');
            await expect(subheading(c)).toHaveText('Sub more');

            await c.editField('header', 'header');
            await collaboration.type(' from C');
            await collaboration.settle();
            await expect(heading(a)).toHaveText('Heading from C');
            await expect(heading(b)).toHaveText('Heading from C');
            expectNoErrors(collaboration);
        });

        test('a header card adds no Y.Doc and no provider', async () => {
            await openWithHeader();
            await a.editField('header', 'header');
            await collaboration.type('!');
            await collaboration.settle();

            for (const client of [a, b]) {
                expect(await client.stats()).toEqual({docs: 1, providersCreated: 1, providers: 1});
            }
            expect(await collaboration.rooms()).toEqual(['main']);
        });
    });

    // The email card's text is several paragraphs and lists, and marks
    // replacement strings as they are typed. That rule runs in the editor of
    // the writer who types; the others receive the marked text.
    test.describe('email card text', () => {
        const emailText = (client: Client) => client.field('email', 'html');

        async function openWithEmail() {
            await collaboration.open({content: documentOf([paragraph('Body'), emailCard('<p>Hello</p>'), paragraph('')])});
            for (const client of [a, b]) {
                await expect(emailText(client)).toHaveText('Hello');
            }
        }

        test('text and a replacement string typed by A appear for B, marked, and B\'s for A', async () => {
            await openWithEmail();

            await a.editField('email', 'html');
            await collaboration.type(' {first_name}!');
            await collaboration.settle();
            await expect(emailText(b)).toHaveText('Hello {first_name}!');
            await expect(emailText(b).locator('code')).toHaveText('{first_name}');

            await b.editField('email', 'html');
            await collaboration.type(' Bye {last_name}');
            await collaboration.settle();
            await expect(emailText(a)).toHaveText('Hello {first_name}! Bye {last_name}');
            await expect(emailText(a).locator('code')).toHaveText(['{first_name}', '{last_name}']);

            const saved = await Promise.all([a, b].map(client => client.savedCards('email')));
            expect(saved[0][0].html).toMatch(/^<p[^>]*><span[^>]*>Hello <\/span><code[^>]*><span[^>]*>\{first_name\}<\/span><\/code><span[^>]*>! Bye <\/span><code[^>]*><span[^>]*>\{last_name\}<\/span><\/code><\/p>$/);
            expect(saved[0][0]).not.toHaveProperty('$slots');
            expect(saved[1]).toEqual(saved[0]);
            expectNoErrors(collaboration);
        });

        test('typing by A and B in the text at once merges', async () => {
            await openWithEmail();

            await b.setOnline(false);
            await a.editField('email', 'html');
            await collaboration.type(' AAA');
            await b.editField('email', 'html');
            await collaboration.type(' BBB');
            await expect(emailText(a)).toHaveText('Hello AAA');
            await expect(emailText(b)).toHaveText('Hello BBB');

            await b.setOnline(true);
            await collaboration.settle();

            const merged = await emailText(a).textContent();
            expect(merged).toContain('AAA');
            expect(merged).toContain('BBB');
            await expect(emailText(b)).toHaveText(merged!);
            expectNoErrors(collaboration);
        });

        test('undo removes A\'s typing in the body and the email text in the order it was typed', async () => {
            await openWithEmail();
            await a.clickParagraph(0);
            await collaboration.type(' one');
            await collaboration.pause();
            await a.editField('email', 'html');
            await collaboration.type(' two');
            await collaboration.pause();
            await a.clickParagraph(0);
            await collaboration.type(' three');
            await collaboration.pause();
            await collaboration.settle();
            await expect(b.paragraphs.first()).toHaveText('Body one three');
            await expect(emailText(b)).toHaveText('Hello two');

            await collaboration.page.keyboard.press(UNDO);
            await collaboration.settle();
            await expect(b.paragraphs.first()).toHaveText('Body one');
            await expect(emailText(b)).toHaveText('Hello two');

            await collaboration.page.keyboard.press(UNDO);
            await collaboration.settle();
            await expect(emailText(a)).toHaveText('Hello');
            await expect(emailText(b)).toHaveText('Hello');
            await expect(b.paragraphs.first()).toHaveText('Body one');
            expectNoErrors(collaboration);
        });

        test('a client that joins later sees the paragraphs, a list and a replacement string, and can edit them', async () => {
            await openWithEmail();
            await a.editField('email', 'html');
            await collaboration.type(' {first_name}');
            await collaboration.page.keyboard.press('Enter');
            await collaboration.type('- item');
            await collaboration.settle();

            const c = await collaboration.addClient('C');
            await expect(emailText(c).locator('p')).toHaveText('Hello {first_name}');
            await expect(emailText(c).locator('code')).toHaveText('{first_name}');
            await expect(emailText(c).locator('ul > li')).toHaveText('item');

            await c.editField('email', 'html');
            await collaboration.type(' from C');
            await collaboration.settle();
            await expect(emailText(a)).toContainText('from C');
            const saved = await Promise.all([a, b, c].map(client => client.savedCards('email')));
            expect(saved[1]).toEqual(saved[0]);
            expect(saved[2]).toEqual(saved[0]);
            expectNoErrors(collaboration);
        });

        test('an email card adds no Y.Doc and no provider', async () => {
            await openWithEmail();
            await a.editField('email', 'html');
            await collaboration.type('!');
            await collaboration.settle();

            for (const client of [a, b]) {
                expect(await client.stats()).toEqual({docs: 1, providersCreated: 1, providers: 1});
            }
            expect(await collaboration.rooms()).toEqual(['main']);
        });
    });

    test.describe('a callout and a toggle in one document', () => {
        test('both cards load from a saved post and the callout still syncs', async () => {
            await collaboration.open({content: documentOf([
                paragraph('Body'),
                calloutCard('<p><span>Callout</span></p>'),
                toggleCard('<span>Heading</span>', '<p><span>Content</span></p>'),
                paragraph('')
            ])});

            for (const client of [a, b]) {
                await expect(client.calloutText()).toHaveText('Callout');
                await expect(client.card('toggle')).toBeVisible();
            }

            await b.editCallout();
            await collaboration.type(' edited');
            await collaboration.settle();
            await expect(a.calloutText()).toHaveText('Callout edited');
            await expect.poll(async () => (await a.savedCallouts())[0]?.calloutText).toContain('Callout edited');

            await expect(b.toggleField('heading')).toHaveText('Heading');
            await expect(b.toggleField('content')).toHaveText('Content');

            // every field of both cards is in the main document
            expect((await collaboration.rooms()).length).toBe(1);
        });
    });
});
