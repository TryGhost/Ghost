import {FIREFOX_FAILURES, ctrlOrCmd, fixmeInFirefox, focusEditor, initialize, insertCard, moveToLineStart} from '../utils/e2e';
import {expect, test} from '@playwright/test';

// Keys pressed in a card's own editors, such as a callout's text or a code
// card's caption. Lexical passes the commands a card editor doesn't handle on
// to the main editor, where Koenig's card behaviour also listens.

// Each top-level node as `p:<text>` or `<card type>:<the card editor's HTML>`,
// without the white-space styles and text direction Lexical writes into card HTML
async function documentSummary(page) {
    const json = await page.evaluate(() => JSON.stringify(window.lexicalEditor.getEditorState().toJSON().root.children.map((node) => {
        if (node.type === 'paragraph') {
            return `p:${node.children.map(child => child.text).join('')}`;
        }
        return `${node.type}:${node.calloutText ?? node.content ?? node.caption}`;
    })));
    return JSON.parse(json.replace(/ dir=\\"\w+\\"| style=\\"white-space: pre-wrap;\\"/g, ''));
}

async function expectDocument(page, expected: string[]) {
    await expect.poll(() => documentSummary(page)).toEqual(expected);
}

async function selectBackwardsInCardEditor(page, cardName: string, count: number) {
    for (let i = 0; i < count; i++) {
        await page.keyboard.press('Shift+ArrowLeft');
    }
    // Lexical reads the selection when Chrome reports it, after the key press
    await expect.poll(() => page.evaluate((name) => {
        // a card field's selection is the main editor's
        const editor = document.querySelector(`[data-kg-card="${name}"] [data-lexical-editor]`)?.__lexicalEditor ?? window.lexicalEditor;
        return editor.getEditorState().read(() => editor.getEditorState()._selection?.getTextContent());
    }, cardName)).toHaveLength(count);
}

test.describe('Keys in card editors', async () => {
    let page;

    test.beforeAll(async ({browser}) => {
        page = await browser.newPage();
    });

    test.beforeEach(async () => {
        await initialize({page});
        await focusEditor(page);
    });

    test.afterAll(async () => {
        await page.close();
    });

    test.describe('callout text', function () {
        test.beforeEach(async () => {
            await insertCard(page, {cardName: 'callout'});
        });

        test('Enter adds a paragraph after the card and moves the caret there', async function () {
            await page.keyboard.type('Callout');
            await page.keyboard.press('Enter');
            await page.keyboard.type('After');

            await expectDocument(page, ['callout:<p><span>Callout</span></p>', 'p:After', 'p:']);
        });

        test('Shift+Enter adds a line break', async function () {
            await page.keyboard.type('One');
            await page.keyboard.press('Shift+Enter');
            await page.keyboard.type('Two');

            await expectDocument(page, ['callout:<p><span>One</span><br><span>Two</span></p>', 'p:']);
        });

        test('Backspace, Delete and the arrow keys edit the text', async function () {
            await page.keyboard.type('Hello');
            await page.keyboard.press('ArrowLeft');
            await page.keyboard.press('ArrowLeft');
            await page.keyboard.press('Backspace');
            await page.keyboard.press('Delete');
            await page.keyboard.press('ArrowRight');
            await page.keyboard.type('!');

            await expectDocument(page, ['callout:<p><span>Heo!</span></p>', 'p:']);
            await expect(page.locator('[data-kg-card="callout"]')).toHaveAttribute('data-kg-card-editing', 'true');
        });

        test('Backspace in empty text keeps the card', async function () {
            await page.keyboard.type('A');
            await page.keyboard.press('Backspace');
            await page.keyboard.press('Backspace');
            await page.keyboard.type('B');

            await expectDocument(page, ['callout:<p><span>B</span></p>', 'p:']);
            await expect(page.locator('[data-kg-card="callout"]')).toHaveAttribute('data-kg-card-editing', 'true');
        });

        test('Delete in empty text keeps the card', async function () {
            await page.keyboard.type('A');
            await page.keyboard.press('Backspace');
            await page.keyboard.press('Delete');
            await page.keyboard.type('B');

            await expectDocument(page, ['callout:<p><span>B</span></p>', 'p:']);
            await expect(page.locator('[data-kg-card="callout"]')).toHaveAttribute('data-kg-card-editing', 'true');
        });

        test('Backspace and Delete at the edges of the text change nothing', async function () {
            await page.keyboard.type('Text');
            await page.keyboard.press('Delete');
            await moveToLineStart(page);
            await page.keyboard.press('Backspace');
            await page.keyboard.type('More ');

            await expectDocument(page, ['callout:<p><span>More Text</span></p>', 'p:']);
        });

        test('Cmd+B formats the selected text', async function () {
            await page.keyboard.type('Bold');
            await selectBackwardsInCardEditor(page, 'callout', 2);
            await page.keyboard.press(`${ctrlOrCmd(page)}+b`);

            await expectDocument(page, ['callout:<p><span>Bo</span><b><strong>ld</strong></b></p>', 'p:']);
        });

        test('Escape with the emoji menu open closes the menu and keeps editing', async function () {
            await page.keyboard.type(':tac', {delay: 10});
            await expect(page.getByTestId('emoji-menu')).toBeVisible();

            await page.keyboard.press('Escape');

            await expect(page.getByTestId('emoji-menu')).not.toBeVisible();
            await expect(page.locator('[data-kg-card="callout"]')).toHaveAttribute('data-kg-card-editing', 'true');
            await page.keyboard.type('o');
            await expectDocument(page, ['callout:<p><span>:taco</span></p>', 'p:']);
        });

        test('the arrow keys and Enter pick from the emoji menu', async function () {
            await page.keyboard.type(':smile', {delay: 10});
            await expect(page.getByTestId('emoji-menu')).toBeVisible();
            // the menu's search for the last letters typed can still be running
            await expect(page.getByTestId('emoji-option-0')).toContainText('smile');

            await page.keyboard.press('ArrowDown');
            await expect(page.getByTestId('emoji-option-1')).toHaveAttribute('aria-selected', 'true');
            const second = await page.getByTestId('emoji-option-1').locator('span').first().textContent();
            await page.keyboard.press('Enter');

            await expect(page.getByTestId('emoji-menu')).not.toBeVisible();
            await expect(page.locator('[data-kg-card="callout"]')).toHaveAttribute('data-kg-card-editing', 'true');
            await expectDocument(page, [`callout:<p><span>${second}</span></p>`, 'p:']);
        });

        test('/ and @ are typed as text', async function () {
            await page.keyboard.type('/image @Ghost', {delay: 10});

            await expect(page.locator('[data-kg-slash-menu]')).not.toBeVisible();
            await expectDocument(page, ['callout:<p><span>/image @Ghost</span></p>', 'p:']);
        });
    });

    // The browser can move the caret out of a card's text into the paragraph
    // around the card, where Lexical measures what Backspace and Delete remove
    test.describe('callout text after a paragraph', function () {
        test.beforeEach(async () => {
            await page.keyboard.type('Before');
            await page.keyboard.press('Enter');
            await insertCard(page, {cardName: 'callout'});
        });

        for (const key of ['Backspace', 'Delete']) {
            test(`${key} in empty text keeps the card and the paragraph`, async function () {
                await page.keyboard.type('A');
                await page.keyboard.press('Backspace');
                await page.keyboard.press(key);
                await page.keyboard.type('B');

                await expectDocument(page, ['p:Before', 'callout:<p><span>B</span></p>', 'p:']);
            });
        }
    });

    test.describe('toggle content', function () {
        test.beforeEach(async () => {
            await insertCard(page, {cardName: 'toggle'});
            await page.keyboard.type('Heading');
            await page.keyboard.press('Enter');
        });

        test('Enter splits the content into paragraphs and Backspace joins them', async function () {
            await page.keyboard.type('OneTwo');
            for (let i = 0; i < 3; i++) {
                await page.keyboard.press('ArrowLeft');
            }
            await page.keyboard.press('Enter');

            await expectDocument(page, ['toggle:<p><span>One</span></p><p><span>Two</span></p>', 'p:']);

            await page.keyboard.press('Backspace');

            await expectDocument(page, ['toggle:<p><span>OneTwo</span></p>', 'p:']);
        });

        test('Ctrl+L makes a list', async function () {
            await page.keyboard.type('Item');
            await page.keyboard.press('Control+KeyL');

            await expectDocument(page, ['toggle:<ul><li value="1"><span>Item</span></li></ul>', 'p:']);
        });

        test('Enter in an empty list item ends the list', async function () {
            await page.keyboard.type('- One');
            await page.keyboard.press('Enter');
            await page.keyboard.press('Enter');
            await page.keyboard.type('After');

            await expectDocument(page, ['toggle:<ul><li value="1"><span>One</span></li></ul><p><span>After</span></p>', 'p:']);
        });

        test('Backspace at the start of a list item turns it into a paragraph', async function () {
            await page.keyboard.type('- One');
            await moveToLineStart(page);
            await page.keyboard.press('Backspace');

            await expectDocument(page, ['toggle:<p><span>One</span></p>', 'p:']);
        });

        test('Escape leaves edit mode and keeps the card selected', async function () {
            await page.keyboard.type('Content');
            await page.keyboard.press('Escape');

            await expect(page.locator('[data-kg-card="toggle"]')).toHaveAttribute('data-kg-card-editing', 'false');
            await expect(page.locator('[data-kg-card="toggle"]')).toHaveAttribute('data-kg-card-selected', 'true');
        });

        test('Cmd+Enter leaves edit mode and Enter then adds a paragraph after the card', async function () {
            await page.keyboard.type('Content');
            await page.keyboard.press(`${ctrlOrCmd(page)}+Enter`);
            await expect(page.locator('[data-kg-card="toggle"]')).toHaveAttribute('data-kg-card-editing', 'false');

            await page.keyboard.press('Enter');
            await page.keyboard.type('After');

            await expectDocument(page, ['toggle:<p><span>Content</span></p>', 'p:After', 'p:']);
        });
    });

    test.describe('code card caption', function () {
        test.beforeEach(async () => {
            fixmeInFirefox(FIREFOX_FAILURES.codeCardShortcut);
            await page.keyboard.type('```js ', {delay: 10});
            await page.waitForSelector('[data-kg-card="codeblock"] .cm-editor');
            await page.keyboard.type('code', {delay: 10});
            // leaving the code editor puts the caret in the caption
            await page.keyboard.press(`${ctrlOrCmd(page)}+Enter`);
        });

        test('Backspace edits the caption and Enter moves to a paragraph after the card', async function () {
            await page.keyboard.type('Captions');
            await page.keyboard.press('Backspace');
            await page.keyboard.press('Enter');
            await page.keyboard.type('After');

            await expectDocument(page, ['codeblock:<p><span>Caption</span></p>', 'p:After']);
        });

        test('ArrowDown moves to the paragraph after the card', async function () {
            await page.keyboard.type('Caption');
            await page.keyboard.press('Enter');
            await page.keyboard.type('After');
            await page.click('[data-testid="codeblock-caption"]');

            await page.keyboard.press('ArrowDown');
            await page.keyboard.type('Start ');

            await expectDocument(page, ['codeblock:<p><span>Caption</span></p>', 'p:Start After']);
        });

        test('Cmd+Z undoes typing in the caption', async function () {
            await page.keyboard.type('Caption');
            await expectDocument(page, ['codeblock:<p><span>Caption</span></p>']);

            await page.keyboard.press(`${ctrlOrCmd(page)}+z`);

            await expectDocument(page, ['codeblock:']);
        });
    });
});
