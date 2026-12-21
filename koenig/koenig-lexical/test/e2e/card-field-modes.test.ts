import fs from 'fs';
import path from 'path';
import {E2E_PORT} from '../../playwright.config';
import {expect, test} from '@playwright/test';
import {fileURLToPath} from 'url';
import {focusEditor, initialize, insertCard} from '../utils/e2e';
import type {Page} from '@playwright/test';

// An editor keeps card fields in nested editors or in slots, as its host asks
// when it is created. A post saved by one kind of editor has to open in the
// other with nothing lost, because a site can be switched either way between
// two visits to a post. These tests pick the kind per page, whichever way the
// rest of the suite is running.

type Mode = 'nested' | 'slots';

const uri = (mode: Mode, content?: unknown) => {
    return `/#/?cardFields=${mode}&content=${content ? encodeURIComponent(JSON.stringify(content)) : 'false'}`;
};

// the element that holds a field's content in each kind of editor
const fieldSelector = (mode: Mode) => (mode === 'slots' ? '[data-lexical-slot]' : '[data-lexical-editor]');

// Opens the demo in a page of its own, so the editor is built for `mode`
async function open(page: Page, mode: Mode, content?: unknown) {
    await page.goto('about:blank');
    await initialize({page, uri: uri(mode, content)});
    // the editor has the node that holds a slot's paragraphs only when it keeps fields in slots
    expect(await page.evaluate(() => window.lexicalEditor._nodes.has('card-field-blocks'))).toBe(mode === 'slots');
}

const savedDocument = (page: Page) => page.evaluate(() => window.lexicalEditor.getEditorState().toJSON());

const cardsOf = (document: {root: {children: Array<Record<string, unknown>>}}) => {
    return document.root.children.filter(node => node.type === 'callout' || node.type === 'toggle');
};

// A callout with formatted text on two lines, and a toggle with a heading and
// content of two paragraphs around a list
async function writeCards(page: Page) {
    await focusEditor(page);
    await insertCard(page, {cardName: 'callout'});
    await page.keyboard.type('Callout **bold** text');
    await page.keyboard.press('Shift+Enter');
    await page.keyboard.type('second line');
    await page.keyboard.press('Enter');

    await insertCard(page, {cardName: 'toggle'});
    await page.keyboard.type('Heading *italic*');
    await page.keyboard.press('Enter');
    await page.keyboard.type('First paragraph');
    await page.keyboard.press('Enter');
    await page.keyboard.type('- item one');
    await page.keyboard.press('Enter');
    await page.keyboard.type('item two');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Last paragraph');
    await page.keyboard.press('Escape');
}

const OTHER: Record<Mode, Mode> = {nested: 'slots', slots: 'nested'};

// The six cards with a caption, as a saved post has them before a caption is typed
const PNG = `http://localhost:${E2E_PORT}/Koenig-editor-1.png`;
const CAPTION_CARDS = ['image', 'gallery', 'video', 'embed', 'bookmark', 'codeblock'];
const captionCardsDocument = () => {
    const paragraph = (value: string) => ({children: [{detail: 0, format: 0, mode: 'normal', style: '', text: value, type: 'extended-text', version: 1}], direction: 'ltr', format: '', indent: 0, type: 'paragraph', version: 1});
    const cards = [
        {type: 'image', version: 1, src: PNG, width: 600, height: 400, title: '', alt: '', caption: '', cardWidth: 'regular', href: ''},
        {type: 'gallery', version: 1, images: [{row: 0, src: PNG, width: 600, height: 400, fileName: 'one.png'}, {row: 0, src: PNG, width: 600, height: 400, fileName: 'two.png'}], caption: ''},
        {type: 'video', version: 1, src: '/video.mp4', width: 1600, height: 900, duration: 60, caption: '', cardWidth: 'regular', thumbnailSrc: PNG, thumbnailWidth: 600, thumbnailHeight: 400},
        {type: 'embed', version: 1, url: 'https://example.com/embed', embedType: 'rich', html: '<p>Embedded</p>', metadata: {}, caption: ''},
        {type: 'bookmark', version: 1, url: 'https://example.com', metadata: {title: 'A bookmark', description: 'Described', publisher: 'Example'}, caption: ''},
        {type: 'codeblock', version: 1, code: 'let a = 1;', language: 'javascript', caption: ''}
    ];
    return {root: {children: [paragraph('Start'), ...cards, paragraph('End')], direction: null, format: '', indent: 0, type: 'root', version: 1}};
};

const captionCardsOf = (document: {root: {children: Array<Record<string, unknown>>}}) => {
    return document.root.children.filter(node => CAPTION_CARDS.includes(node.type as string));
};

// Selects each card with a click on the card and types its caption, with a
// format and a link in it
async function writeCaptions(page: Page) {
    for (const type of CAPTION_CARDS) {
        const card = page.locator(`[data-kg-card="${type}"]`);
        await card.scrollIntoViewIfNeeded();
        await card.click({position: {x: 20, y: 20}});
        await expect(card).toHaveAttribute('data-kg-card-selected', 'true');
        // The text ends in a word. A caption that ends in a space is saved
        // with it once and without it after the next load, by both kinds.
        await page.keyboard.type(`A **${type}** caption with [a link](https://ghost.org/${type}) inside`);
        await expect(card.locator('figcaption a')).toHaveText('a link');
    }
    await page.locator('[data-kg="editor"] > [data-lexical-editor] > p').first().click();
}

// The cards with settings: header, signup, call to action, product, email
// and email call to action
const SETTINGS_CARDS = ['header', 'signup', 'call-to-action', 'product', 'email', 'email-cta'];
// how many fields each shows while it isn't being edited, given what writeSettingsCards types
const SETTINGS_CARD_FIELDS: Record<string, number> = {header: 2, signup: 3, 'call-to-action': 2, product: 2, email: 1, 'email-cta': 1};

const settingsCardsOf = (document: {root: {children: Array<Record<string, unknown>>}}) => {
    return document.root.children.filter(node => SETTINGS_CARDS.includes(node.type as string));
};

// Types into every field of each card: formats, a link, line breaks, lists, a
// heading where the card takes one, and a replacement string in the cards
// that mark them
async function writeSettingsCards(page: Page) {
    const insert = async (query: string, label: string, type: string) => {
        await page.keyboard.type(`/${query}`);
        await page.locator(`[data-kg-card-menu-item="${label}"]`).click();
        await expect(page.locator(`[data-kg-card="${type}"]`)).toHaveAttribute('data-kg-card-editing', 'true');
    };
    // Escape leaves a card selected, and Enter then starts a paragraph after it
    const leaveCard = async () => {
        await page.keyboard.press('Escape');
        await page.keyboard.press('Enter');
    };
    await focusEditor(page);

    await insert('header', 'Header', 'header');
    await page.keyboard.type('Header *italic*');
    await page.keyboard.press('Shift+Enter');
    await page.keyboard.type('second line');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Subheader with [a link](https://ghost.org/header) inside');
    await leaveCard();

    await insert('signup', 'Signup', 'signup');
    await page.keyboard.type(' *now*');
    await page.keyboard.press('Enter');
    await page.keyboard.type(' **today**');
    await page.keyboard.press('Enter');
    await page.keyboard.type(' Promise');
    await leaveCard();

    await insert('call-to-action', 'Call to action', 'call-to-action');
    await page.keyboard.type('## Offer');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Hi {first_name}, **save**');
    await page.keyboard.press('Enter');
    await page.keyboard.type('- item one');
    await page.keyboard.press('Enter');
    await page.keyboard.type('item two');
    await leaveCard();

    await insert('product', 'Product', 'product');
    await page.keyboard.type('Product *title*');
    await page.keyboard.press('Enter');
    await page.keyboard.type('First paragraph');
    await page.keyboard.press('Enter');
    await page.keyboard.type('- item one');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Last paragraph');
    await leaveCard();

    await insert('email', 'Email content', 'email');
    await page.keyboard.type(' thanks, {last_name}');
    await page.keyboard.press('Enter');
    await page.keyboard.type('- item');
    await leaveCard();

    await insert('email-cta', 'Email call to action', 'email-cta');
    await page.keyboard.type('Dear {first_name}');
    await page.keyboard.press('Shift+Enter');
    await page.keyboard.type('**upgrade**');
    await leaveCard();
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const storedDocumentsDir = path.join(__dirname, '../../../kg-lexical-html-renderer/test/fixtures/stored-documents');
const storedDocuments = fs.readdirSync(path.join(__dirname, 'fixtures/stored-documents')).map(file => path.basename(file, '.saved.json'));

test.describe('Card field modes', () => {
    for (const mode of ['nested', 'slots'] as const) {
        const other = OTHER[mode];

        test(`cards written with ${mode} fields open with ${other} fields and are saved back unchanged`, async ({page}) => {
            await open(page, mode);
            await writeCards(page);
            const written = await savedDocument(page);

            // what was typed is what the test thinks it typed
            const [callout, toggle] = cardsOf(written);
            expect(callout.calloutText).toContain('<strong');
            expect(callout.calloutText).toContain('<br>');
            expect(toggle.heading).toContain('<em');
            expect(toggle.content).toMatch(/<p.*First paragraph.*<\/p><ul[^>]*><li.*item one.*<\/li><li.*item two.*<\/li><\/ul><p.*Last paragraph.*<\/p>/);
            expect(JSON.stringify(written)).not.toContain('$slots');

            // opened by the other kind of editor
            await open(page, other, written);
            await expect(page.locator(`[data-kg-card="callout"] ${fieldSelector(other)}`)).toHaveText(/Callout bold text\s*second line/);
            await expect(page.locator(`[data-kg-card="toggle"] ${fieldSelector(other)}`)).toHaveCount(2);
            await expect(page.locator(`[data-kg-card] ${fieldSelector(mode)}`)).toHaveCount(0);
            const reopened = await savedDocument(page);
            expect(reopened).toEqual(written);

            // and back again
            await open(page, mode, reopened);
            await expect(page.locator(`[data-kg-card="toggle"] ${fieldSelector(mode)}`)).toHaveCount(2);
            expect(await savedDocument(page)).toEqual(written);
        });

        test(`an edit made with ${other} fields to cards written with ${mode} fields is kept`, async ({page}) => {
            await open(page, mode);
            await writeCards(page);
            const written = await savedDocument(page);

            await open(page, other, written);
            await page.locator('[data-kg-card="toggle"]').click();
            await page.locator('[data-kg-card="toggle"]').click();
            await expect(page.locator('[data-kg-card="toggle"]')).toHaveAttribute('data-kg-card-editing', 'true');
            await page.locator(`[data-kg-card="toggle"] ${fieldSelector(other)}`).nth(1).locator('p').last().click();
            await page.keyboard.press('End');
            await page.keyboard.type(' edited');
            await page.keyboard.press('Escape');
            const edited = await savedDocument(page);
            expect(cardsOf(edited)[1].content).toContain('Last paragraph edited');
            expect(cardsOf(edited)[0]).toEqual(cardsOf(written)[0]);

            await open(page, mode, edited);
            await expect(page.locator(`[data-kg-card="toggle"] ${fieldSelector(mode)}`).nth(1)).toContainText('Last paragraph edited');
            expect(await savedDocument(page)).toEqual(edited);
        });
    }

    for (const mode of ['nested', 'slots'] as const) {
        const other = OTHER[mode];

        test(`captions written with ${mode} fields open with ${other} fields and are saved back unchanged`, async ({page}) => {
            await open(page, mode, captionCardsDocument());
            await writeCaptions(page);
            const written = await savedDocument(page);

            const captions = captionCardsOf(written);
            expect(captions.map(card => card.type)).toEqual(CAPTION_CARDS);
            for (const card of captions) {
                expect(card.caption).toMatch(new RegExp(`<span[^>]*>A </span><b><strong[^>]*>${card.type}</strong></b><span[^>]*> caption with </span><a href="https://ghost.org/${card.type}"[^>]*><span[^>]*>a link</span></a><span[^>]*> inside</span>`));
            }
            expect(JSON.stringify(written)).not.toContain('$slots');

            // opened by the other kind of editor, every caption is shown and is its kind of field
            await open(page, other, written);
            for (const type of CAPTION_CARDS) {
                await expect(page.locator(`[data-kg-card="${type}"] figcaption ${fieldSelector(other)}`)).toHaveText(`A ${type} caption with a link inside`);
            }
            await expect(page.locator(`[data-kg-card] ${fieldSelector(mode)}`)).toHaveCount(0);
            const reopened = await savedDocument(page);
            expect(reopened).toEqual(written);

            // and back again
            await open(page, mode, reopened);
            await expect(page.locator(`[data-kg-card] figcaption ${fieldSelector(mode)}`)).toHaveCount(CAPTION_CARDS.length);
            expect(await savedDocument(page)).toEqual(written);
        });

        test(`a caption edited with ${other} fields on cards written with ${mode} fields is kept`, async ({page}) => {
            await open(page, mode, captionCardsDocument());
            await writeCaptions(page);
            const written = await savedDocument(page);

            await open(page, other, written);
            for (const type of ['image', 'codeblock']) {
                const card = page.locator(`[data-kg-card="${type}"]`);
                await card.scrollIntoViewIfNeeded();
                await card.click({position: {x: 20, y: 20}});
                await expect(card).toHaveAttribute('data-kg-card-selected', 'true');
                await page.keyboard.type('edited');
                await expect(card.locator('figcaption')).toContainText('edited');
            }
            await page.locator('[data-kg="editor"] > [data-lexical-editor] > p').first().click();
            const edited = await savedDocument(page);
            const editedCaptions = captionCardsOf(edited);
            const writtenCaptions = captionCardsOf(written);
            for (const [index, type] of CAPTION_CARDS.entries()) {
                if (type === 'image' || type === 'codeblock') {
                    expect(editedCaptions[index].caption).toContain('edited');
                } else {
                    expect(editedCaptions[index]).toEqual(writtenCaptions[index]);
                }
            }

            await open(page, mode, edited);
            await expect(page.locator(`[data-kg-card="image"] figcaption ${fieldSelector(mode)}`)).toContainText('edited');
            expect(await savedDocument(page)).toEqual(edited);
        });
    }

    for (const mode of ['nested', 'slots'] as const) {
        const other = OTHER[mode];

        test(`cards with settings written with ${mode} fields open with ${other} fields and are saved back unchanged`, async ({page}) => {
            await open(page, mode);
            await writeSettingsCards(page);
            const written = await savedDocument(page);

            // what was typed is what the test thinks it typed
            const [header, signup, callToAction, product, email, emailCta] = settingsCardsOf(written);
            expect(settingsCardsOf(written).map(card => card.type)).toEqual(SETTINGS_CARDS);
            expect(header.header).toMatch(/^<span[^>]*>Header <\/span><i><em[^>]*>italic<\/em><\/i><br><span[^>]*>second line<\/span>$/);
            expect(header.subheader).toMatch(/^<span[^>]*>Subheader with <\/span><a href="https:\/\/ghost.org\/header"[^>]*><span[^>]*>a link<\/span><\/a><span[^>]*> inside<\/span>$/);
            expect(signup.header).toMatch(/<em[^>]*>now<\/em>/);
            expect(signup.subheader).toMatch(/<strong[^>]*>today<\/strong>/);
            expect(signup.disclaimer).toMatch(/Unsubscribe anytime\. Promise<\/span>$/);
            expect(callToAction.sponsorLabel).toMatch(/^<p[^>]*><span[^>]*>SPONSORED<\/span><\/p>$/);
            expect(callToAction.textValue).toMatch(/^<h2[^>]*>.*Offer.*<\/h2><p[^>]*>.*Hi .*<code[^>]*>.*\{first_name\}.*<\/code>.*<strong[^>]*>save<\/strong>.*<\/p><ul[^>]*><li[^>]*>.*item one.*<\/li><li[^>]*>.*item two.*<\/li><\/ul>$/);
            expect(product.productTitle).toMatch(/^<span[^>]*>Product <\/span><i><em[^>]*>title<\/em><\/i>$/);
            expect(product.productDescription).toMatch(/^<p[^>]*>.*First paragraph.*<\/p><ul[^>]*><li[^>]*>.*item one.*<\/li><\/ul><p[^>]*>.*Last paragraph.*<\/p>$/);
            expect(email.html).toMatch(/^<p[^>]*>.*Hey .*<code[^>]*>.*\{first_name, "there"\}.*<\/code>.*, thanks, .*<code[^>]*>.*\{last_name\}.*<\/code>.*<\/p><ul[^>]*><li[^>]*>.*item.*<\/li><\/ul>$/);
            expect(emailCta.html).toMatch(/^<p[^>]*><span[^>]*>Dear <\/span><span[^>]*>\{first_name\}<\/span><br><b><strong[^>]*>upgrade<\/strong><\/b><\/p>$/);
            expect(JSON.stringify(written)).not.toContain('$slots');

            // opened by the other kind of editor, every field is shown and is its kind of field
            await open(page, other, written);
            for (const type of SETTINGS_CARDS) {
                await expect(page.locator(`[data-kg-card="${type}"] ${fieldSelector(other)}`)).toHaveCount(SETTINGS_CARD_FIELDS[type]);
            }
            await expect(page.locator(`[data-kg-card="header"] ${fieldSelector(other)}`).first()).toHaveText(/Header italic\s*second line/);
            await expect(page.locator(`[data-kg-card="email"] ${fieldSelector(other)} code`)).toHaveText(['{first_name, "there"}', '{last_name}']);
            await expect(page.locator(`[data-kg-card] ${fieldSelector(mode)}`)).toHaveCount(0);
            const reopened = await savedDocument(page);
            expect(reopened).toEqual(written);

            // and back again
            await open(page, mode, reopened);
            for (const type of SETTINGS_CARDS) {
                await expect(page.locator(`[data-kg-card="${type}"] ${fieldSelector(mode)}`)).toHaveCount(SETTINGS_CARD_FIELDS[type]);
            }
            expect(await savedDocument(page)).toEqual(written);
        });

        test(`an edit made with ${other} fields to cards with settings written with ${mode} fields is kept`, async ({page}) => {
            await open(page, mode);
            await writeSettingsCards(page);
            const written = await savedDocument(page);

            // the second field of a header and the only field of an email card
            await open(page, other, written);
            for (const [type, nth] of [['header', 1], ['email', 0]] as const) {
                const card = page.locator(`[data-kg-card="${type}"]`);
                await card.scrollIntoViewIfNeeded();
                await card.click();
                await card.click();
                await expect(card).toHaveAttribute('data-kg-card-editing', 'true');
                // a click past the end of the paragraph's last line puts the caret at its end
                const paragraph = card.locator(fieldSelector(other)).nth(nth).locator('p').first();
                const box = (await paragraph.boundingBox())!;
                await paragraph.click({position: {x: box.width - 2, y: box.height - 4}});
                await page.keyboard.type(' edited');
                await page.keyboard.press('Escape');
            }
            const edited = await savedDocument(page);
            const editedCards = settingsCardsOf(edited);
            const writtenCards = settingsCardsOf(written);
            expect(editedCards[0].subheader).toMatch(/ inside edited<\/span>$/);
            expect(editedCards[0].header).toEqual(writtenCards[0].header);
            // text typed at the end of a replacement string joins it, in both kinds of editor
            expect(editedCards[4].html).toMatch(/\{last_name\} edited<\/span><\/code><\/p><ul/);
            for (const index of [1, 2, 3, 5]) {
                expect(editedCards[index]).toEqual(writtenCards[index]);
            }

            await open(page, mode, edited);
            await expect(page.locator(`[data-kg-card="header"] ${fieldSelector(mode)}`).nth(1)).toContainText('inside edited');
            expect(await savedDocument(page)).toEqual(edited);
        });
    }

    // The documents Lexical 0.13.1 stored, with every card and legacy node.
    // stored-documents.test.ts checks what each kind of editor saves against
    // what Koenig saved then, with text direction left out; this compares the
    // two kinds with each other, with nothing left out.
    for (const name of storedDocuments) {
        test(`both kinds of editor save the stored document ${name} identically`, async ({page}) => {
            const stored = JSON.parse(fs.readFileSync(path.join(storedDocumentsDir, `${name}.json`), 'utf8'));

            await open(page, 'nested', stored);
            const savedByNested = await savedDocument(page);
            await open(page, 'slots', stored);
            const savedBySlots = await savedDocument(page);
            expect(savedBySlots).toEqual(savedByNested);

            // and each opens what the other saved without changing it
            await open(page, 'nested', savedBySlots);
            expect(await savedDocument(page)).toEqual(savedByNested);
        });
    }

    // Ghost Admin mounts a second, hidden editor beside the one on screen, so
    // the kind of field can't be something the whole page shares
    test('two editors on one page keep fields differently, and only the one with slots collaborates', async ({page}) => {
        const errors: string[] = [];
        page.on('console', (message) => {
            if (message.type() === 'error') {
                errors.push(message.text());
            }
        });
        await page.goto('about:blank');
        const emptyDocument = {root: {children: [{children: [], direction: null, format: '', indent: 0, type: 'paragraph', version: 1}], direction: null, format: '', indent: 0, type: 'root', version: 1}};
        await initialize({page, uri: `/#/collaboration?clients=2&nestedClients=B&content=${encodeURIComponent(JSON.stringify(emptyDocument))}`});

        const client = (name: string) => page.locator(`[data-collaboration-client="${name}"]`);
        const savedCallout = (name: string) => page.evaluate((clientName) => {
            const editor = window.__collaboration!.clients[clientName].editor!;
            return editor.getEditorState().toJSON().root.children.find(node => node.type === 'callout') as Record<string, unknown> | undefined;
        }, name);

        for (const name of ['A', 'B']) {
            await client(name).locator('[data-kg="editor"] > [data-lexical-editor] > p').first().click();
            await page.keyboard.type('/callout');
            await expect(page.locator('[data-kg-card-menu-item="callout" i][data-kg-cardmenu-selected="true"]')).toBeVisible();
            await page.keyboard.press('Enter');
            await expect(client(name).locator('[data-kg-card="callout"]')).toHaveAttribute('data-kg-card-editing', 'true');
            await page.keyboard.type(`Typed in ${name}`);
            await page.keyboard.press('Escape');
        }

        await expect(client('A').locator('[data-kg-card="callout"] [data-lexical-slot]')).toHaveText('Typed in A');
        await expect(client('A').locator('[data-kg-card="callout"] [data-lexical-editor]')).toHaveCount(0);
        await expect(client('B').locator('[data-kg-card="callout"] [data-lexical-editor]')).toHaveText('Typed in B');
        await expect(client('B').locator('[data-kg-card="callout"] [data-lexical-slot]')).toHaveCount(0);

        expect((await savedCallout('A'))?.calloutText).toContain('Typed in A');
        expect((await savedCallout('B'))?.calloutText).toContain('Typed in B');

        // B asked for collaboration with nested editors: it was refused, said
        // so, and edits a document of its own
        await expect(client('A').locator('[data-kg-card="callout"]')).toHaveCount(1);
        await expect(client('B').locator('[data-kg-card="callout"]')).toHaveCount(1);
        expect(errors.some(error => error.includes('`enableMultiplayer` needs `cardFieldMode="slots"`'))).toBe(true);
        expect(await page.evaluate(() => window.__collaboration!.clients.B.yjsDocMap?.size ?? 0)).toBe(0);
    });
});
