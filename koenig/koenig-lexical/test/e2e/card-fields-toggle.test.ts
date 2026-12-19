import {cardFieldSelector, focusEditor, initialize, insertCard, pasteHtml} from '../utils/e2e';
import {expect, test} from '@playwright/test';
import type {Page} from '@playwright/test';

// What a writer can do in a toggle card's two fields: a heading of one
// paragraph, and content of several paragraphs and lists. Every test passes
// whether the fields are nested editors or slots, so the file says what the
// card does and not how.

const toggle = (page: Page) => page.locator('[data-kg-card="toggle"]');
const heading = (page: Page) => toggle(page).locator(cardFieldSelector('heading')).nth(0);
const content = (page: Page) => toggle(page).locator(cardFieldSelector()).nth(1);

// the saved toggle, without the white-space styles and text direction Lexical writes into card HTML
async function savedToggle(page: Page): Promise<{heading: string; content: string}> {
    const saved = await page.evaluate(() => {
        return window.lexicalEditor.getEditorState().toJSON().root.children.find(node => node.type === 'toggle') as unknown as Record<string, string>;
    });
    const plain = (html: string) => html.replace(/ dir="\w+"| style="white-space: pre-wrap;"| value="\d+"/g, '');
    return {heading: plain(saved.heading), content: plain(saved.content)};
}

async function expectToggle(page: Page, expected: {heading: string; content: string}) {
    await expect.poll(() => savedToggle(page)).toEqual(expected);
}

test.describe('Toggle heading and content', async () => {
    let page: Page;

    test.beforeAll(async ({browser}) => {
        page = await browser.newPage();
    });

    test.beforeEach(async () => {
        await initialize({page});
        await focusEditor(page);
        await insertCard(page, {cardName: 'toggle'});
    });

    test.afterAll(async () => {
        await page.close();
    });

    test('a new toggle is edited straight away, with the caret in its heading', async function () {
        await expect(toggle(page)).toHaveAttribute('data-kg-card-editing', 'true');
        await expect(heading(page)).toBeFocused();
        await page.keyboard.type('Heading');

        await expectToggle(page, {heading: '<span>Heading</span>', content: ''});
    });

    test('Enter in the heading moves to the content, and Enter there makes a paragraph', async function () {
        await page.keyboard.type('Heading');
        await page.keyboard.press('Enter');
        await expect(content(page)).toBeFocused();
        await page.keyboard.type('One');
        await page.keyboard.press('Enter');
        await page.keyboard.type('Two');

        await expectToggle(page, {heading: '<span>Heading</span>', content: '<p><span>One</span></p><p><span>Two</span></p>'});
        await expect(toggle(page)).toHaveAttribute('data-kg-card-editing', 'true');
    });

    test('Shift+Enter makes a line break in either field', async function () {
        await page.keyboard.type('Line one');
        await page.keyboard.press('Shift+Enter');
        await page.keyboard.type('line two');
        await page.keyboard.press('Enter');
        await page.keyboard.type('Content one');
        await page.keyboard.press('Shift+Enter');
        await page.keyboard.type('content two');

        await expectToggle(page, {
            heading: '<span>Line one</span><br><span>line two</span>',
            content: '<p><span>Content one</span><br><span>content two</span></p>'
        });
    });

    test('Tab and the arrow keys move between the heading and the content', async function () {
        await page.keyboard.type('Heading');
        await page.keyboard.press('Tab');
        await expect(content(page)).toBeFocused();
        await page.keyboard.type('Content');

        await page.keyboard.press('ArrowUp');
        await expect(heading(page)).toBeFocused();
        await page.keyboard.type('!');

        await page.keyboard.press('ArrowDown');
        await expect(content(page)).toBeFocused();
        await page.keyboard.type('!');

        // the arrow keys keep the caret's column, which depends on the font,
        // so the test says which field each "!" is in and not where in its text
        const saved = await savedToggle(page);
        const text = await page.evaluate((html) => {
            const parse = (field: string) => new DOMParser().parseFromString(field, 'text/html').body.textContent;
            return {heading: parse(html.heading), content: parse(html.content)};
        }, saved);
        expect(text.heading).toHaveLength('Heading!'.length);
        expect(text.heading.replace('!', '')).toEqual('Heading');
        expect(text.content).toHaveLength('Content!'.length);
        expect(text.content.replace('!', '')).toEqual('Content');
    });

    test('the arrow keys leave the last field for the paragraph below, and the card is no longer edited', async function () {
        await page.keyboard.type('Heading');
        await page.keyboard.press('Enter');
        await page.keyboard.type('Content');
        await page.keyboard.press('ArrowDown');

        await expect(toggle(page)).toHaveAttribute('data-kg-card-editing', 'false');
        await page.keyboard.type('Below');
        await expectToggle(page, {heading: '<span>Heading</span>', content: '<p><span>Content</span></p>'});
        await expect(page.locator('[data-kg="editor"] > [data-lexical-editor] > p').last()).toHaveText('Below');
    });

    test('Escape selects the card, and typing then does not reach its fields', async function () {
        await page.keyboard.type('Heading');
        await page.keyboard.press('Escape');

        await expect(toggle(page)).toHaveAttribute('data-kg-card-selected', 'true');
        await expect(toggle(page)).toHaveAttribute('data-kg-card-editing', 'false');
        await expect(heading(page)).toHaveAttribute('contenteditable', 'false');
        await expect(content(page)).toHaveAttribute('contenteditable', 'false');
    });

    test('a toggle with nothing in it is removed when it is left, and one with content only is kept', async function () {
        await page.keyboard.press('Escape');
        await page.keyboard.press('ArrowDown');
        await expect(toggle(page)).toHaveCount(0);

        await insertCard(page, {cardName: 'toggle'});
        await page.keyboard.press('Enter');
        await page.keyboard.type('Content only');
        await page.keyboard.press('Escape');
        await page.keyboard.press('ArrowDown');
        await expect(toggle(page)).toHaveCount(1);
        await expectToggle(page, {heading: '', content: '<p><span>Content only</span></p>'});
    });

    test('bold and italic apply in both fields', async function () {
        await page.keyboard.type('**Bold** heading');
        await page.keyboard.press('Enter');
        await page.keyboard.type('*Italic* content');

        await expectToggle(page, {
            heading: '<b><strong>Bold</strong></b><span> heading</span>',
            content: '<p><i><em class="italic">Italic</em></i><span> content</span></p>'
        });
    });

    test('a list shortcut makes a list in the content, and stays as typed in the heading', async function () {
        await page.keyboard.type('- heading');
        await page.keyboard.press('Enter');
        await page.keyboard.type('- one');
        await page.keyboard.press('Enter');
        await page.keyboard.type('two');
        await page.keyboard.press('Enter');
        await page.keyboard.press('Enter');
        await page.keyboard.type('After');

        await expectToggle(page, {
            heading: '<span>- heading</span>',
            content: '<ul><li><span>one</span></li><li><span>two</span></li></ul><p><span>After</span></p>'
        });
    });

    test('heading, quote and divider shortcuts stay as typed in the content', async function () {
        await page.keyboard.press('Enter');
        await page.keyboard.type('# heading');
        await page.keyboard.press('Enter');
        await page.keyboard.type('> quote');
        await page.keyboard.press('Enter');
        await page.keyboard.type('---');
        await page.keyboard.press('Enter');
        await page.keyboard.type('/image');

        await expectToggle(page, {
            heading: '',
            content: '<p><span># heading</span></p><p><span>&gt; quote</span></p><p><span>---</span></p><p><span>/image</span></p>'
        });
        await expect(page.locator('[data-kg-slash-menu]')).toHaveCount(0);
        await expect(page.locator('[data-kg-plus-button]')).not.toBeVisible();
    });

    test('pasted headings become paragraphs in the content and lists are kept', async function () {
        await page.keyboard.press('Enter');
        await pasteHtml(page, '<h2>Title</h2><p>Para</p><ul><li>Item</li></ul>');

        await expectToggle(page, {
            heading: '',
            content: '<p><span>Title</span></p><p><span>Para</span></p><ul><li><span>Item</span></li></ul>'
        });
    });

    test('of several pasted paragraphs the heading takes the first', async function () {
        await pasteHtml(page, '<p>First</p><p>Second</p>');

        await expectToggle(page, {heading: '<span>First</span>', content: ''});
    });

    test('Backspace at the start of the content keeps the card and its heading', async function () {
        await page.keyboard.type('Heading');
        await page.keyboard.press('Enter');
        await page.keyboard.press('Backspace');
        await page.keyboard.press('Backspace');
        await page.keyboard.type('x');

        await expect(toggle(page)).toHaveCount(1);
        await expectToggle(page, {heading: '<span>Heading</span>', content: '<p><span>x</span></p>'});
    });

    test('a saved toggle is saved again as it was', async function () {
        const stored = {
            type: 'toggle',
            version: 1,
            heading: '<span style="white-space: pre-wrap;">Stored </span><b><strong style="white-space: pre-wrap;">heading</strong></b>',
            content: '<p dir="ltr"><span style="white-space: pre-wrap;">One</span></p><ul dir="ltr"><li value="1"><span style="white-space: pre-wrap;">Item</span></li></ul><p dir="ltr"><span style="white-space: pre-wrap;">Two</span><br><span style="white-space: pre-wrap;">lines</span></p>'
        };
        const document = {root: {children: [stored], direction: null, format: '', indent: 0, type: 'root', version: 1}};
        await initialize({page, uri: `/#/?content=${encodeURIComponent(JSON.stringify(document))}`});

        await expect(content(page)).toContainText('lines');
        const saved = await page.evaluate(() => window.lexicalEditor.getEditorState().toJSON().root.children[0] as unknown as Record<string, string>);
        expect(saved.heading).toBe(stored.heading);
        expect(saved.content).toBe(stored.content);
        expect(Object.keys(saved)).not.toContain('$slots');
    });
});
