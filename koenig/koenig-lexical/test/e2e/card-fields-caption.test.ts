import {CARD_FIELD_MODE, cardFieldSelector, ctrlOrCmd, initialize, pasteHtml} from '../utils/e2e';
import {E2E_PORT} from '../../playwright.config';
import {expect, test} from '@playwright/test';
import type {Page} from '@playwright/test';

// What a card's caption does, for the six cards that have one. Every test
// passes with the caption in a nested editor and in a slot; the suite runs
// once for each (see CARD_FIELD_MODE in utils/e2e.ts).

const PNG = `http://localhost:${E2E_PORT}/Koenig-editor-1.png`;
const text = (value: string) => ({detail: 0, format: 0, mode: 'normal', style: '', text: value, type: 'extended-text', version: 1});
const paragraph = (value = '') => ({children: value ? [text(value)] : [], direction: 'ltr', format: '', indent: 0, type: 'paragraph', version: 1});
const imageCard = (caption = '') => ({type: 'image', version: 1, src: PNG, width: 600, height: 400, title: '', alt: '', caption, cardWidth: 'regular', href: ''});
const codeCard = (caption = '') => ({type: 'codeblock', version: 1, code: 'let a = 1;', language: 'javascript', caption});
const withContent = (children: unknown[]) => `/#/?content=${encodeURIComponent(JSON.stringify({root: {children, direction: null, format: '', indent: 0, type: 'root', version: 1}}))}`;

const card = (page: Page, type = 'image') => page.locator(`[data-kg-card="${type}"]`);
const caption = (page: Page, type = 'image') => card(page, type).locator(`figcaption ${cardFieldSelector('caption')}`);

// Each top-level node as `p:<text>` or `<card type>:<caption HTML>`, without
// the white-space styles and text direction Lexical writes into card HTML
async function documentSummary(page: Page): Promise<string[]> {
    const json = await page.evaluate(() => JSON.stringify(window.lexicalEditor.getEditorState().toJSON().root.children.map((node) => {
        if (node.type === 'paragraph') {
            return `p:${(node.children as Array<{text: string}>).map(child => child.text).join('')}`;
        }
        return `${node.type}:${node.caption}`;
    })));
    return JSON.parse(json.replace(/ dir=\\"\w+\\"| style=\\"white-space: pre-wrap;\\"/g, ''));
}

async function expectDocument(page: Page, expected: string[]) {
    await expect.poll(() => documentSummary(page)).toEqual(expected);
}

async function selectCard(page: Page, type = 'image') {
    await card(page, type).locator(type === 'image' ? 'img' : 'pre').click();
    await expect(card(page, type)).toHaveAttribute('data-kg-card-selected', 'true');
}

// The caret Lexical has for the caption, as an offset into its text node, or
// null while it has none. A nested editor has its own selection; a slot's is
// the main editor's.
async function captionCaret(page: Page, type = 'image'): Promise<number | null> {
    return page.evaluate((cardType) => {
        const nested = document.querySelector(`[data-kg-card="${cardType}"] figcaption [data-lexical-editor]`) as unknown as {__lexicalEditor?: typeof window.lexicalEditor} | null;
        const editor = nested?.__lexicalEditor ?? window.lexicalEditor;
        const selection = editor.getEditorState()._selection as {anchor?: {offset: number; getNode(): {getTopLevelElement(): unknown}}} | null;
        return selection?.anchor ? selection.anchor.offset : null;
    }, type);
}

// Puts the caret at the end of the caption of a card that shows one, and
// waits for Lexical to have read it: Chrome reports a caret after the click
// or key that moved it, and a key pressed before then is handled as if the
// caret were still where it was.
//
// It then waits as long as a person takes to reach for the next key. With a
// nested editor, what Escape, the arrow keys and the delete keys do in the
// first moments after a click into a caption varies from run to run; after
// the pause it doesn't. A slot gives the same result with or without it.
async function clickCaptionEnd(page: Page, type = 'image') {
    const box = (await caption(page, type).boundingBox())!;
    const length = ((await caption(page, type).textContent()) ?? '').length;
    await caption(page, type).click({position: {x: box.width - 3, y: box.height / 2}});
    await expect(caption(page, type)).toBeFocused();
    await expect.poll(() => captionCaret(page, type)).toBe(length);
    await page.waitForTimeout(150);
}

async function pressAndWaitForCaret(page: Page, key: string, offset: number) {
    await page.keyboard.press(key);
    await expect.poll(() => captionCaret(page)).toBe(offset);
}

test.describe('Card captions', async () => {
    let page: Page;

    test.beforeAll(async ({browser}) => {
        page = await browser.newPage();
    });

    test.afterAll(async () => {
        await page.close();
    });

    test.describe('showing', function () {
        test('an empty caption is shown only while its card is selected', async function () {
            await initialize({page, uri: withContent([paragraph('Before'), imageCard(), paragraph('After')])});
            await expect(card(page).locator('figcaption')).toHaveCount(0);

            await selectCard(page);
            await expect(caption(page)).toBeVisible();
            await expect(card(page).locator('figcaption')).toContainText('Type caption for image (optional)');

            await page.locator('[data-kg="editor"] > [data-lexical-editor] > p').first().click();
            await expect(card(page)).toHaveAttribute('data-kg-card-selected', 'false');
            await expect(card(page).locator('figcaption')).toHaveCount(0);
        });

        test('a caption with text stays shown, without its placeholder, when its card is deselected', async function () {
            await initialize({page, uri: withContent([paragraph('Before'), imageCard(), paragraph('After')])});
            await selectCard(page);
            await page.keyboard.type('Typed');
            await expect(card(page).locator('figcaption')).not.toContainText('Type caption for image (optional)');

            await page.locator('[data-kg="editor"] > [data-lexical-editor] > p').first().click();
            await expect(card(page)).toHaveAttribute('data-kg-card-selected', 'false');
            await expect(caption(page)).toHaveText('Typed');
        });

        test('a caption emptied and left is hidden again and saved as empty', async function () {
            await initialize({page, uri: withContent([paragraph('Before'), imageCard('Old'), paragraph('After')])});
            await clickCaptionEnd(page);
            await pressAndWaitForCaret(page, 'Backspace', 2);
            await pressAndWaitForCaret(page, 'Backspace', 1);
            await pressAndWaitForCaret(page, 'Backspace', 0);
            await expect(caption(page)).toHaveText('');

            await page.locator('[data-kg="editor"] > [data-lexical-editor] > p').first().click();
            await expect(card(page).locator('figcaption')).toHaveCount(0);
            await expectDocument(page, ['p:Before', 'image:', 'p:After']);
        });
    });

    test.describe('the caret', function () {
        test('a click in the caption of a card that is not selected selects the card and edits the caption', async function () {
            await initialize({page, uri: withContent([paragraph('Before'), imageCard('Caption'), paragraph('After')])});
            await clickCaptionEnd(page);
            await expect(card(page)).toHaveAttribute('data-kg-card-selected', 'true');
            await expect(card(page)).toHaveAttribute('data-kg-card-editing', 'false');

            await page.keyboard.type(' more');
            await expectDocument(page, ['p:Before', 'image:<span>Caption more</span>', 'p:After']);
        });

        test('a click in the caption of a selected code card edits the caption, not the code', async function () {
            await initialize({page, uri: withContent([paragraph('Before'), codeCard('Caption'), paragraph('After')])});
            await selectCard(page, 'codeblock');
            await clickCaptionEnd(page, 'codeblock');
            await expect(card(page, 'codeblock')).toHaveAttribute('data-kg-card-editing', 'false');

            await page.keyboard.type('!');
            await expectDocument(page, ['p:Before', 'codeblock:<p><span>Caption!</span></p>', 'p:After']);
        });

        test('typing on a selected card adds to the end of its caption', async function () {
            await initialize({page, uri: withContent([paragraph('Before'), imageCard('Caption'), paragraph('After')])});
            await selectCard(page);
            await page.keyboard.type('!');
            await expect(caption(page)).toBeFocused();
            await expectDocument(page, ['p:Before', 'image:<span>Caption!</span>', 'p:After']);
        });

        test('ArrowUp in a caption moves the caret to the block above the card', async function () {
            await initialize({page, uri: withContent([paragraph('Before'), imageCard('Caption'), paragraph('After')])});
            await clickCaptionEnd(page);
            await page.keyboard.press('ArrowUp');
            await expect(card(page)).toHaveAttribute('data-kg-card-selected', 'false');
            await page.keyboard.type('!');
            await expectDocument(page, ['p:Before!', 'image:<span>Caption</span>', 'p:After']);
        });

        test('ArrowDown in a caption moves the caret to the block below the card', async function () {
            await initialize({page, uri: withContent([paragraph('Before'), imageCard('Caption'), paragraph('After')])});
            await clickCaptionEnd(page);
            await page.keyboard.press('ArrowDown');
            await expect(card(page)).toHaveAttribute('data-kg-card-selected', 'false');
            await page.keyboard.type('!');
            await expectDocument(page, ['p:Before', 'image:<span>Caption</span>', 'p:!After']);
        });

        test('ArrowRight at the end of a caption moves the caret to the block below the card', async function () {
            await initialize({page, uri: withContent([paragraph('Before'), imageCard('Caption'), paragraph('After')])});
            await clickCaptionEnd(page);
            await page.keyboard.press('ArrowRight');
            await page.keyboard.type('!');
            await expectDocument(page, ['p:Before', 'image:<span>Caption</span>', 'p:!After']);
        });

        test('ArrowLeft at the start of a caption moves the caret to the block above the card', async function () {
            await initialize({page, uri: withContent([paragraph('Before'), imageCard('Cap'), paragraph('After')])});
            await clickCaptionEnd(page);
            await pressAndWaitForCaret(page, 'ArrowLeft', 2);
            await pressAndWaitForCaret(page, 'ArrowLeft', 1);
            await pressAndWaitForCaret(page, 'ArrowLeft', 0);
            await page.keyboard.press('ArrowLeft');
            await expect(card(page)).toHaveAttribute('data-kg-card-selected', 'false');
            await page.keyboard.type('!');
            await expectDocument(page, ['p:Before!', 'image:<span>Cap</span>', 'p:After']);
        });

        test('Escape in a caption takes the caret out of it', async function () {
            await initialize({page, uri: withContent([paragraph('Before'), imageCard('Caption'), paragraph('After')])});
            await clickCaptionEnd(page);
            await page.keyboard.press('Escape');
            await expect(caption(page)).not.toBeFocused();

            // DIFFERENCE: with a nested editor Escape gives the browser's
            // focus to the main editor, which has no caret, so the browser
            // puts one at the start of the document and the card is
            // deselected. With a slot the card stays selected, as a callout
            // does when Escape leaves its text.
            if (CARD_FIELD_MODE === 'nested') {
                await expect(card(page)).toHaveAttribute('data-kg-card-selected', 'false');
                await page.keyboard.type('!');
                await expectDocument(page, ['p:!Before', 'image:<span>Caption</span>', 'p:After']);
            } else {
                await expect(card(page)).toHaveAttribute('data-kg-card-selected', 'true');
                await page.keyboard.press('Backspace');
                await expectDocument(page, ['p:Before', 'p:After']);
            }
        });

        for (const key of ['Backspace', 'Delete']) {
            test(`${key} in an empty caption keeps the card`, async function () {
                await initialize({page, uri: withContent([paragraph('Before'), imageCard('C'), paragraph('After')])});
                await clickCaptionEnd(page);
                await pressAndWaitForCaret(page, 'Backspace', 0);
                await page.keyboard.press(key);
                await page.keyboard.press(key);
                await expectDocument(page, ['p:Before', 'image:', 'p:After']);

                // DIFFERENCE: with a nested editor the key deselects the card,
                // the empty caption goes away with the browser's focus in it,
                // and the keyboard is left with nothing to type into. With a
                // slot the caret stays in the caption.
                if (CARD_FIELD_MODE === 'nested') {
                    await expect(card(page)).toHaveAttribute('data-kg-card-selected', 'false');
                    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
                } else {
                    await expect(card(page)).toHaveAttribute('data-kg-card-selected', 'true');
                    await page.keyboard.type('New');
                    await expectDocument(page, ['p:Before', 'image:<span>New</span>', 'p:After']);
                }
            });
        }
    });

    test.describe('Enter', function () {
        test('Enter leaves the caption for a new paragraph after the card', async function () {
            await initialize({page, uri: withContent([paragraph('Before'), imageCard('Caption'), paragraph('After')])});
            await clickCaptionEnd(page);
            await page.keyboard.press('Enter');
            await page.keyboard.type('New');
            await expectDocument(page, ['p:Before', 'image:<span>Caption</span>', 'p:New', 'p:After']);
        });

        test('Shift+Enter breaks the line in the caption, which is saved as a space', async function () {
            await initialize({page, uri: withContent([paragraph('Before'), imageCard('One'), paragraph('After')])});
            await clickCaptionEnd(page);
            await page.keyboard.press('Shift+Enter');
            await page.keyboard.type('Two');
            await expect(caption(page).locator('br')).toHaveCount(1);
            await expectDocument(page, ['p:Before', 'image:<span>One</span> <span>Two</span>', 'p:After']);
        });

        test('Cmd+Enter in an image caption moves to a new paragraph and does not open the settings', async function () {
            await initialize({page, uri: withContent([paragraph('Before'), imageCard('Caption'), paragraph('After')])});
            await clickCaptionEnd(page);
            await page.keyboard.press(`${ctrlOrCmd(page)}+Enter`);
            await expect(card(page)).toHaveAttribute('data-kg-card-editing', 'false');
            await page.keyboard.type('New');
            await expectDocument(page, ['p:Before', 'image:<span>Caption</span>', 'p:New', 'p:After']);
        });

        test('Cmd+Enter in a code card caption opens the code for editing, and the caption is kept', async function () {
            await initialize({page, uri: withContent([paragraph('Before'), codeCard('Caption'), paragraph('After')])});
            await clickCaptionEnd(page, 'codeblock');
            await page.keyboard.type('!');
            await page.keyboard.press(`${ctrlOrCmd(page)}+Enter`);
            await expect(card(page, 'codeblock')).toHaveAttribute('data-kg-card-editing', 'true');
            await expect(card(page, 'codeblock').locator('.cm-content')).toBeFocused();

            // typing goes to the code, not to the caption that is no longer shown
            await page.keyboard.type('// ');
            await page.keyboard.press(`${ctrlOrCmd(page)}+Enter`);
            await expect(card(page, 'codeblock')).toHaveAttribute('data-kg-card-editing', 'false');
            await expect(caption(page, 'codeblock')).toHaveText('Caption!');
            const saved = await page.evaluate(() => window.lexicalEditor.getEditorState().toJSON().root.children[1]);
            expect(saved.code).toContain('// ');
            expect(saved.caption).toContain('Caption!');
        });
    });

    test.describe('content', function () {
        test('block shortcuts stay as typed and text formats apply', async function () {
            await initialize({page, uri: withContent([paragraph('Before'), imageCard(), paragraph('After')])});
            await selectCard(page);
            await page.keyboard.type('# - > **bold**');
            await expect(caption(page).locator('strong')).toHaveText('bold');
            await expect(caption(page)).toHaveText('# - > bold');
            await expect(caption(page).locator('h1, ul, blockquote')).toHaveCount(0);
        });

        test('the card menus do not open in a caption', async function () {
            await initialize({page, uri: withContent([paragraph('Before'), imageCard(), paragraph('After')])});
            await selectCard(page);
            await page.keyboard.type('/');
            await expect(caption(page)).toHaveText('/');
            await expect(page.locator('[data-kg-slash-menu]')).toHaveCount(0);
            await expect(page.locator('[data-kg-plus-button]')).toBeHidden();
        });

        test('of several pasted paragraphs a caption takes the first', async function () {
            await initialize({page, uri: withContent([paragraph('Before'), imageCard(), paragraph('After')])});
            await selectCard(page);
            await page.keyboard.type('x');
            await pasteHtml(page, '<p>One</p><p>Two</p><hr>');
            await expect(caption(page)).toHaveText('xOne');
            await expect(caption(page).locator('p')).toHaveCount(1);
        });

        test('typing in a caption is undone and redone in the order it was typed', async function () {
            await initialize({page, uri: withContent([paragraph('Before'), imageCard(), paragraph('After')])});
            await selectCard(page);
            await page.keyboard.type('Caption');
            await expectDocument(page, ['p:Before', 'image:<span>Caption</span>', 'p:After']);

            await page.keyboard.press(`${ctrlOrCmd(page)}+z`);
            await expectDocument(page, ['p:Before', 'image:', 'p:After']);
            await page.keyboard.press(`${ctrlOrCmd(page)}+Shift+z`);
            await expectDocument(page, ['p:Before', 'image:<span>Caption</span>', 'p:After']);
        });

        test('a caption counts towards the word count', async function () {
            await initialize({page, uri: withContent([paragraph('One two'), imageCard('three four five'), paragraph('six')])});
            await expect(page.getByTestId('word-count')).toHaveText('6');

            await clickCaptionEnd(page);
            await page.keyboard.type(' seven eight');
            await expect(page.getByTestId('word-count')).toHaveText('8');
        });
    });

    test.describe('stored and copied', function () {
        // DIFFERENCE: a caption is one paragraph, but stored HTML can hold
        // more. A nested editor shows them all until the caption is edited;
        // an image then saves the first only, because it saves its caption
        // without the paragraph, and the other cards save them all. A slot is
        // one paragraph from the start, so the paragraphs become lines of it,
        // and a line break in a caption is saved as a space.
        test('a caption stored as two paragraphs is opened and saved', async function () {
            const gallery = {type: 'gallery', version: 1, images: [{row: 0, src: PNG, width: 600, height: 400, fileName: 'one.png'}], caption: '<p>One</p><p>Two</p>'};
            await initialize({page, uri: withContent([paragraph('Before'), imageCard('<p>One</p><p>Two</p>'), gallery, paragraph('After')])});

            for (const type of ['image', 'gallery']) {
                await expect(caption(page, type)).toContainText('One');
                await expect(caption(page, type)).toContainText('Two');
            }
            await expectDocument(page, CARD_FIELD_MODE === 'slots'
                ? ['p:Before', 'image:<span>One</span> <span>Two</span>', 'gallery:<p><span>One</span> <span>Two</span></p>', 'p:After']
                : ['p:Before', 'image:<span>One</span>', 'gallery:<p><span>One</span></p><p><span>Two</span></p>', 'p:After']);
        });

        // DIFFERENCE: with a nested editor the copied HTML has the caption the
        // card was created with, because the card renders that and not what
        // was typed since. With a slot it has the caption as it is.
        test('the copied HTML of an image holds its caption', async function () {
            await initialize({page, uri: withContent([paragraph('Before'), imageCard('Stored'), paragraph('After')])});
            await clickCaptionEnd(page);
            await page.keyboard.type(' typed');
            await expectDocument(page, ['p:Before', 'image:<span>Stored typed</span>', 'p:After']);
            // out of the caption, then the card as a whole
            await page.keyboard.press('Escape');
            await selectCard(page);
            await expect(caption(page)).not.toBeFocused();

            const html = await page.evaluate(() => {
                const event = new ClipboardEvent('copy', {clipboardData: new DataTransfer(), bubbles: true, cancelable: true});
                document.activeElement!.dispatchEvent(event);
                return event.clipboardData!.getData('text/html');
            });
            expect(html).toContain('<figcaption>');
            expect(html).toContain('Stored');
            expect(html.includes('Stored typed')).toBe(CARD_FIELD_MODE === 'slots');
        });
    });

    test.describe('alt text', function () {
        test('switching to the alt text and back keeps the caption and what is typed after', async function () {
            await initialize({page, uri: withContent([paragraph('Before'), imageCard('Caption'), paragraph('After')])});
            await clickCaptionEnd(page);
            await page.keyboard.type('!');

            await page.getByTestId('alt-toggle-button').click();
            await expect(card(page).locator('figcaption input')).toBeFocused();
            await page.keyboard.type('Alt');
            await page.getByTestId('alt-toggle-button').click();

            await expect(caption(page)).toHaveText('Caption!');
            await clickCaptionEnd(page);
            await page.keyboard.type('?');
            const saved = await page.evaluate(() => window.lexicalEditor.getEditorState().toJSON().root.children[1]);
            expect(saved.alt).toBe('Alt');
            expect(saved.caption).toContain('Caption!?');
        });
    });

    test.describe('read-only', function () {
        test('a caption can not be edited in a read-only editor', async function () {
            await initialize({page, uri: withContent([paragraph('Before'), imageCard('Caption'), paragraph('After')])});
            await page.evaluate(() => window.lexicalEditor.setEditable(false));
            await expect(caption(page)).toHaveAttribute('contenteditable', 'false');
            await expect(caption(page)).toHaveText('Caption');

            await page.evaluate(() => window.lexicalEditor.setEditable(true));
            await expect(caption(page)).toHaveAttribute('contenteditable', 'true');
        });
    });
});
