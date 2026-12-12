import {E2E_PORT} from '../../playwright.config';
import {cardFieldSelector, ctrlOrCmd, focusEditor, initialize, insertCard, paste, pasteHtml, pasteLexical, selectBackwards} from '../utils/e2e';
import {expect, test} from '@playwright/test';
import type {Page} from '@playwright/test';

// Lexical pastes its own clipboard format only between editors that share a
// namespace, and falls back to the HTML otherwise. Card editors and captions
// share the main editor's namespace, so content keeps its Lexical form when it
// moves between them. Pasting only the Lexical format shows that it was used.
const LEXICAL = 'application/x-lexical-editor';

const PNG = `http://localhost:${E2E_PORT}/Koenig-editor-1.png`;
const text = (value: string, format = 0) => ({detail: 0, format, mode: 'normal', style: '', text: value, type: 'extended-text', version: 1});
const paragraph = (...children: unknown[]) => ({children, direction: 'ltr', format: '', indent: 0, type: 'paragraph', version: 1});
const list = (...children: unknown[]) => ({children: [{children, direction: 'ltr', format: '', indent: 0, type: 'listitem', value: 1, version: 1}], direction: 'ltr', format: '', indent: 0, listType: 'bullet', start: 1, tag: 'ul', type: 'list', version: 1});
const imageCard = (caption = '') => ({type: 'image', version: 1, src: PNG, width: 600, height: 400, title: '', alt: '', caption, cardWidth: 'regular', href: ''});
const withContent = (children: unknown[]) => `/#/?content=${encodeURIComponent(JSON.stringify({root: {children, direction: null, format: '', indent: 0, type: 'root', version: 1}}))}`;

// copies the focused editor's selection the way Lexical does for Cmd+C, into a
// clipboard of the test's own so parallel tests can't change it
async function copySelection(page: Page): Promise<Record<string, string>> {
    return page.evaluate(() => {
        // Firefox gives the event its own clipboardData rather than the one passed in
        const event = new ClipboardEvent('copy', {clipboardData: new DataTransfer(), bubbles: true, cancelable: true});
        document.activeElement!.dispatchEvent(event);
        const clipboardData = event.clipboardData!;
        return Object.fromEntries(clipboardData.types.map(type => [type, clipboardData.getData(type)]));
    });
}

function lexicalNodeTypes(clipboard: Record<string, string>): string[] {
    const types: string[] = [];
    const walk = (nodes: Array<{type: string; children?: unknown[]}>) => {
        for (const node of nodes) {
            types.push(node.type);
            walk((node.children ?? []) as Array<{type: string}>);
        }
    };
    walk(JSON.parse(clipboard[LEXICAL]).nodes);
    return types;
}

const mainEditor = (page: Page) => page.locator('[data-kg="editor"] > [data-lexical-editor]').first();
const calloutEditor = (page: Page) => page.locator(`[data-kg-card="callout"] ${cardFieldSelector('calloutText')}`);
const captionEditor = (page: Page) => page.locator(`[data-kg-card="image"] figcaption ${cardFieldSelector('caption')}`);

async function typeFormattedText(page: Page, plain: string, bold: string) {
    await page.keyboard.type(plain);
    await page.keyboard.press(`${ctrlOrCmd(page)}+B`);
    await page.keyboard.type(bold);
    await page.keyboard.press(`${ctrlOrCmd(page)}+B`);
}

async function selectCaption(page: Page) {
    await page.locator('[data-kg-card="image"] img').click();
    await captionEditor(page).click();
    await expect(captionEditor(page)).toBeFocused();
}

test.describe('Copy and paste between the main editor and nested editors', async () => {
    let page: Page;

    test.beforeAll(async ({browser}) => {
        page = await browser.newPage();
    });

    test.afterAll(async () => {
        await page.close();
    });

    test('pastes text copied in the main editor into a callout', async function () {
        await initialize({page});
        await focusEditor(page);
        await typeFormattedText(page, 'Main ', 'bold');
        await selectBackwards(page, 'Main bold'.length);

        const clipboard = await copySelection(page);
        expect(JSON.parse(clipboard[LEXICAL]).namespace).toBe('KoenigEditor');

        await page.keyboard.press('ArrowRight');
        await page.keyboard.press('Enter');
        await insertCard(page, {cardName: 'callout'});
        await expect(calloutEditor(page)).toBeFocused();
        await pasteLexical(page, clipboard[LEXICAL]);

        await expect(calloutEditor(page)).toHaveText('Main bold');
        await expect(calloutEditor(page).locator('strong')).toHaveText('bold');
    });

    test('pastes text copied in a callout into the main editor', async function () {
        await initialize({page});
        await focusEditor(page);
        await insertCard(page, {cardName: 'callout'});
        await expect(calloutEditor(page)).toBeFocused();
        await typeFormattedText(page, 'Callout ', 'bold');
        await page.keyboard.press(`${ctrlOrCmd(page)}+A`);

        const clipboard = await copySelection(page);
        expect(JSON.parse(clipboard[LEXICAL]).namespace).toBe('KoenigEditor');

        await page.keyboard.press(`${ctrlOrCmd(page)}+Enter`);
        await page.keyboard.press('Enter');
        await expect(mainEditor(page)).toBeFocused();
        await pasteLexical(page, clipboard[LEXICAL]);

        await expect(mainEditor(page).locator(':scope > p').first()).toHaveText('Callout bold');
        await expect(mainEditor(page).locator(':scope > p strong')).toHaveText('bold');
    });

    test('pastes text copied in the main editor into a caption', async function () {
        await initialize({page, uri: withContent([paragraph(text('Main '), text('bold', 1)), imageCard()])});
        await mainEditor(page).locator(':scope > p').click();
        await page.keyboard.press('End');
        await selectBackwards(page, 'Main bold'.length);

        const clipboard = await copySelection(page);
        expect(JSON.parse(clipboard[LEXICAL]).namespace).toBe('KoenigEditor');

        await selectCaption(page);
        await pasteLexical(page, clipboard[LEXICAL]);

        await expect(captionEditor(page)).toHaveText('Main bold');
        await expect(captionEditor(page).locator('strong')).toHaveText('bold');
    });

    test('pastes text copied in a caption into the main editor', async function () {
        await initialize({page, uri: withContent([imageCard('Caption <b>bold</b>'), paragraph(text('After'))])});
        await selectCaption(page);
        await page.keyboard.press(`${ctrlOrCmd(page)}+A`);

        const clipboard = await copySelection(page);
        expect(JSON.parse(clipboard[LEXICAL]).namespace).toBe('KoenigEditor');

        await mainEditor(page).locator(':scope > p').click();
        await page.keyboard.press('End');
        await pasteLexical(page, clipboard[LEXICAL]);

        await expect(mainEditor(page).locator(':scope > p')).toHaveText('AfterCaption bold');
        await expect(mainEditor(page).locator(':scope > p strong')).toHaveText('bold');
    });

    test('pastes a heading copied in the main editor into a call to action', async function () {
        await initialize({page});
        await focusEditor(page);
        await page.keyboard.type('## Heading');
        await page.keyboard.press('Enter');
        await page.keyboard.type('After');
        await page.keyboard.press(`${ctrlOrCmd(page)}+A`);

        const clipboard = await copySelection(page);
        expect(lexicalNodeTypes(clipboard)).toContain('extended-heading');

        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('Enter');
        await insertCard(page, {cardName: 'call-to-action'});
        const ctaEditor = page.locator(`[data-testid="cta-card-content-editor"] ${cardFieldSelector('textValue')}`);
        await ctaEditor.click();
        await expect(ctaEditor).toBeFocused();
        await pasteLexical(page, clipboard[LEXICAL]);

        await expect(ctaEditor.locator('h2')).toHaveText('Heading');
        await expect(ctaEditor).toContainText('After');
    });

    // Word marks strikethrough and highlighted text with classes on spans,
    // which Koenig's text node reads in every editor
    test('keeps the formats of text pasted from Word into a callout', async function () {
        await initialize({page});
        await focusEditor(page);
        await insertCard(page, {cardName: 'callout'});
        await expect(calloutEditor(page)).toBeFocused();
        await pasteHtml(page, '<p><span class="Strikethrough">struck</span> <span class="Highlight">marked</span></p>');

        await expect(calloutEditor(page).locator('.line-through')).toHaveText('struck');
        await expect(calloutEditor(page).locator('mark')).toHaveText('marked');
    });

    test('keeps the formats of text pasted from Word into a caption', async function () {
        await initialize({page, uri: withContent([imageCard(), paragraph(text('After'))])});
        await selectCaption(page);
        await pasteHtml(page, '<p><span class="Strikethrough">struck</span> <span class="Highlight">marked</span></p>');

        await expect(captionEditor(page).locator('.line-through')).toHaveText('struck');
        await expect(captionEditor(page).locator('mark')).toHaveText('marked');
    });

    // a caption holds one paragraph of text and links
    test('keeps cards and lists out of a caption', async function () {
        await initialize({page, uri: withContent([paragraph(text('One')), {type: 'horizontalrule', version: 1}, list(text('Item')), imageCard()])});
        await mainEditor(page).locator(':scope > p').click();
        await page.keyboard.press(`${ctrlOrCmd(page)}+A`);

        const clipboard = await copySelection(page);
        expect(lexicalNodeTypes(clipboard)).toEqual(expect.arrayContaining(['horizontalrule', 'list', 'listitem']));

        await selectCaption(page);
        await paste(page, clipboard);

        await expect(captionEditor(page)).toHaveText('One');
        await expect(captionEditor(page).locator('hr, ul, li, [data-kg-card]')).toHaveCount(0);
        await expect(page.locator('[data-kg-card="horizontalrule"]')).toHaveCount(1);
    });

    // a callout holds one paragraph of text and links
    test('keeps cards and lists out of a callout', async function () {
        await initialize({page});
        await focusEditor(page);
        await page.keyboard.type('One');
        await page.keyboard.press('Enter');
        await page.keyboard.type('---');
        await page.keyboard.type('- Item');
        await page.keyboard.press(`${ctrlOrCmd(page)}+A`);

        const clipboard = await copySelection(page);
        expect(lexicalNodeTypes(clipboard)).toEqual(expect.arrayContaining(['horizontalrule', 'list', 'listitem']));

        await page.keyboard.press('ArrowDown');
        // Lexical reads a caret move when Chrome reports it with selectionchange,
        // which can come after a key pressed straight away
        await page.waitForTimeout(50);
        await page.keyboard.press('Enter');
        await page.keyboard.press('Enter');
        await insertCard(page, {cardName: 'callout'});
        await expect(calloutEditor(page)).toBeFocused();
        await paste(page, clipboard);

        await expect(calloutEditor(page)).toHaveText('One');
        await expect(calloutEditor(page).locator('hr, ul, li, [data-kg-card]')).toHaveCount(0);
        await expect(page.locator('[data-kg-card="horizontalrule"]')).toHaveCount(1);
    });

    // a toggle's content holds paragraphs and lists of text and links
    test('keeps cards but not lists out of a toggle', async function () {
        await initialize({page});
        await focusEditor(page);
        await page.keyboard.type('One');
        await page.keyboard.press('Enter');
        await page.keyboard.type('---');
        await page.keyboard.type('- Item');
        await page.keyboard.press(`${ctrlOrCmd(page)}+A`);

        const clipboard = await copySelection(page);
        expect(lexicalNodeTypes(clipboard)).toEqual(expect.arrayContaining(['horizontalrule', 'list', 'listitem']));

        await page.keyboard.press('ArrowDown');
        // Lexical reads a caret move when Chrome reports it with selectionchange,
        // which can come after a key pressed straight away
        await page.waitForTimeout(50);
        await page.keyboard.press('Enter');
        await page.keyboard.press('Enter');
        await insertCard(page, {cardName: 'toggle'});
        await page.keyboard.type('Heading');
        await page.keyboard.press('Enter');
        const contentEditor = page.locator(`[data-kg-card="toggle"] ${cardFieldSelector()}`).nth(1);
        await expect(contentEditor).toBeFocused();
        await paste(page, clipboard);

        await expect(contentEditor.locator('p')).toHaveText('One');
        await expect(contentEditor.locator('ul > li')).toHaveText('Item');
        await expect(contentEditor.locator('hr, [data-kg-card]')).toHaveCount(0);
        await expect(page.locator('[data-kg-card="horizontalrule"]')).toHaveCount(1);
    });
});

test.describe('Clearing nested editors', async () => {
    let page: Page;

    test.beforeAll(async ({browser}) => {
        page = await browser.newPage();
    });

    test.afterAll(async () => {
        await page.close();
    });

    const cardField = (type: string, field: string) => page.evaluate(([cardType, cardField]) => {
        const card = window.lexicalEditor.getEditorState().toJSON().root.children.find(child => child.type === cardType);
        return card[cardField];
    }, [type, field]);

    test('a callout can be typed in after all its text is deleted', async function () {
        await initialize({page});
        await focusEditor(page);
        await insertCard(page, {cardName: 'callout'});
        await expect(calloutEditor(page)).toBeFocused();
        await page.keyboard.type('Hello');
        await page.keyboard.press(`${ctrlOrCmd(page)}+A`);
        await page.keyboard.press('Backspace');

        await expect(calloutEditor(page)).toHaveText('');
        await expect.poll(() => cardField('callout', 'calloutText')).toBe('');

        await page.keyboard.type('Again');
        await expect(calloutEditor(page)).toHaveText('Again');
        await expect.poll(() => cardField('callout', 'calloutText')).toContain('Again');
    });

    test('a caption can be typed in after all its text is deleted', async function () {
        await initialize({page, uri: withContent([imageCard('Caption <b>bold</b>'), paragraph(text('After'))])});
        await selectCaption(page);
        await page.keyboard.press(`${ctrlOrCmd(page)}+A`);
        await page.keyboard.press('Backspace');

        await expect(captionEditor(page)).toHaveText('');
        await expect.poll(() => cardField('image', 'caption')).toBe('');

        await page.keyboard.type('Again');
        await expect(captionEditor(page)).toHaveText('Again');
        await expect.poll(() => cardField('image', 'caption')).toContain('Again');
    });
});

test.describe('Text direction in nested editors', async () => {
    let page: Page;

    test.beforeAll(async ({browser}) => {
        page = await browser.newPage();
    });

    test.afterAll(async () => {
        await page.close();
    });

    const calloutText = () => page.evaluate(() => {
        const card = window.lexicalEditor.getEditorState().toJSON().root.children.find(child => child.type === 'callout');
        return card.calloutText;
    });

    // The editor lets the browser lay each block out by its text, so the saved
    // HTML must say which way each block runs for the site to do the same
    test('saves each paragraph of a callout with the direction of its text', async function () {
        await initialize({page});
        await focusEditor(page);
        await insertCard(page, {cardName: 'callout'});
        await expect(calloutEditor(page)).toBeFocused();
        await page.keyboard.type('مرحبا بالعالم');
        await expect.poll(calloutText).toBe('<p dir="rtl"><span style="white-space: pre-wrap;">مرحبا بالعالم</span></p>');

        await page.keyboard.press(`${ctrlOrCmd(page)}+A`);
        await page.keyboard.type('Hello');
        await expect.poll(calloutText).toBe('<p dir="ltr"><span style="white-space: pre-wrap;">Hello</span></p>');
    });
});

test.describe('Pasting formats into nested editors', async () => {
    let page: Page;

    test.beforeAll(async ({browser}) => {
        page = await browser.newPage();
    });

    test.afterAll(async () => {
        await page.close();
    });

    const calloutText = () => page.evaluate(() => {
        const card = window.lexicalEditor.getEditorState().toJSON().root.children.find(child => child.type === 'callout');
        return card.calloutText;
    });

    // Lexical saves case formats as text-transform. The card editor doesn't
    // show them, so the site would show the text differently from the editor
    test('saves pasted text in a callout without text-transform', async function () {
        await initialize({page});
        await focusEditor(page);
        await insertCard(page, {cardName: 'callout'});
        await expect(calloutEditor(page)).toBeFocused();
        await pasteHtml(page, '<p><strong style="text-transform: uppercase">Bold upper</strong></p>');

        await expect(calloutEditor(page).locator('strong')).toHaveText('Bold upper');
        await expect.poll(calloutText).toBe('<p dir="ltr"><b><strong style="white-space: pre-wrap;">Bold upper</strong></b></p>');
    });
});
