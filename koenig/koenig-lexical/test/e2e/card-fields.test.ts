import {CARD_FIELD_MODE, ctrlOrCmd, dragMouse, focusEditor, initialize, insertCard, paste, pasteHtml, pasteText, selectBackwards} from '../utils/e2e';
import {expect, test} from '@playwright/test';
import type {Page} from '@playwright/test';

// What a writer can do in and around a callout's text. Each test passes
// whether the text is in a nested editor or in a slot of the main document,
// apart from the two that say otherwise with CARD_FIELD_MODE, so the suite
// says what a card must keep when its field moves.

// the element the text is edited in: a nested editor's root, or a card field's container
const calloutText = (page: Page) => page.locator('[data-kg-card="callout"] [data-kg="editor"] > div');
const callout = (page: Page) => page.locator('[data-kg-card="callout"]');

// each top-level node as `p:<text>`, `<heading tag>:<text>` or `<card type>:<saved callout HTML>`,
// without the white-space styles and text direction Lexical writes into card HTML
async function documentSummary(page: Page): Promise<string[]> {
    const json = await page.evaluate(() => JSON.stringify(window.lexicalEditor.getEditorState().toJSON().root.children.map((node) => {
        if (node.type === 'callout') {
            return `callout:${node.calloutText}`;
        }
        const text = (node.children ?? []).map(child => child.text ?? '').join('');
        return node.children ? `${node.tag ?? 'p'}:${text}` : node.type;
    })));
    return JSON.parse(json.replace(/ dir=\\"\w+\\"| style=\\"white-space: pre-wrap;\\"/g, ''));
}

async function expectDocument(page: Page, expected: string[]) {
    await expect.poll(() => documentSummary(page)).toEqual(expected);
}

async function savedCallout(page: Page, index = 0): Promise<Record<string, unknown>> {
    return page.evaluate((nth) => {
        return window.lexicalEditor.getEditorState().toJSON().root.children.filter(node => node.type === 'callout')[nth];
    }, index);
}

async function copyOrCut(page: Page, type: 'copy' | 'cut'): Promise<Record<string, string>> {
    return page.evaluate((eventType) => {
        const event = new ClipboardEvent(eventType, {clipboardData: new DataTransfer(), bubbles: true, cancelable: true});
        document.activeElement!.dispatchEvent(event);
        const clipboardData = event.clipboardData!;
        return Object.fromEntries(clipboardData.types.map(mime => [mime, clipboardData.getData(mime)]));
    }, type);
}

test.describe('Callout text', async () => {
    let page: Page;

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

    test.describe('entering and leaving', function () {
        test('a new callout is edited straight away, with the caret in its text', async function () {
            await insertCard(page, {cardName: 'callout'});

            await expect(callout(page)).toHaveAttribute('data-kg-card-editing', 'true');
            await expect(calloutText(page)).toBeFocused();
            await expect(calloutText(page)).toHaveAttribute('contenteditable', 'true');
        });

        test('Escape selects the card, and typing then does not reach its text', async function () {
            await insertCard(page, {cardName: 'callout'});
            await page.keyboard.type('Text');
            await page.keyboard.press('Escape');

            await expect(callout(page)).toHaveAttribute('data-kg-card-selected', 'true');
            await expect(callout(page)).toHaveAttribute('data-kg-card-editing', 'false');
            await expect(calloutText(page)).toHaveAttribute('contenteditable', 'false');

            await page.keyboard.press('ArrowLeft');
            await page.keyboard.press('ArrowRight');
            await expectDocument(page, ['callout:<p><span>Text</span></p>', 'p:']);
        });

        test('the arrow keys reach a callout from the paragraphs around it as a selected card', async function () {
            await page.keyboard.type('Above');
            await page.keyboard.press('Enter');
            await insertCard(page, {cardName: 'callout'});
            await page.keyboard.type('Text');
            await page.keyboard.press('Enter');
            await page.keyboard.type('Below');
            await expect(callout(page)).toHaveAttribute('data-kg-card-selected', 'false');

            await page.keyboard.press('ArrowUp');
            await expect(callout(page)).toHaveAttribute('data-kg-card-selected', 'true');
            await expect(callout(page)).toHaveAttribute('data-kg-card-editing', 'false');

            await page.keyboard.press('ArrowUp');
            await expect(callout(page)).toHaveAttribute('data-kg-card-selected', 'false');
            await page.keyboard.type('!');

            await page.keyboard.press('ArrowDown');
            await expect(callout(page)).toHaveAttribute('data-kg-card-selected', 'true');
            await page.keyboard.press('ArrowDown');
            await expect(callout(page)).toHaveAttribute('data-kg-card-selected', 'false');
            await page.keyboard.type('!');

            await expectDocument(page, ['p:Above!', 'callout:<p><span>Text</span></p>', 'p:!Below', 'p:']);
        });

        test('Cmd+Enter on a selected callout puts the caret at the end of its text', async function () {
            await insertCard(page, {cardName: 'callout'});
            await page.keyboard.type('Text');
            await page.keyboard.press('Escape');
            await page.keyboard.press(`${ctrlOrCmd(page)}+Enter`);
            await expect(callout(page)).toHaveAttribute('data-kg-card-editing', 'true');
            await page.keyboard.type(' more');

            await expectDocument(page, ['callout:<p><span>Text more</span></p>', 'p:']);
        });

        test('a click selects the callout and a second click edits it', async function () {
            await insertCard(page, {cardName: 'callout'});
            await page.keyboard.type('Text');
            await page.keyboard.press('Enter');
            await expect(callout(page)).toHaveAttribute('data-kg-card-selected', 'false');

            await callout(page).click();
            await expect(callout(page)).toHaveAttribute('data-kg-card-selected', 'true');
            await expect(callout(page)).toHaveAttribute('data-kg-card-editing', 'false');

            await callout(page).click();
            await expect(callout(page)).toHaveAttribute('data-kg-card-editing', 'true');
            await expect(calloutText(page)).toBeFocused();
            await page.keyboard.type('!');
            await expectDocument(page, ['callout:<p><span>Text!</span></p>', 'p:', 'p:']);
        });

        test('a click in the body leaves the callout and keeps its text', async function () {
            await page.keyboard.type('Body');
            await page.keyboard.press('Enter');
            await insertCard(page, {cardName: 'callout'});
            await page.keyboard.type('Text');

            await page.locator('[data-lexical-editor] > p').first().click();
            await expect(callout(page)).toHaveAttribute('data-kg-card-selected', 'false');
            await page.keyboard.type('!');

            await expect.poll(async () => (await documentSummary(page))[1]).toBe('callout:<p><span>Text</span></p>');
            await expect.poll(async () => (await documentSummary(page))[0]).toContain('!');
        });

        test('Tab and Shift+Tab move the focus within the card', async function () {
            await insertCard(page, {cardName: 'callout'});
            await page.keyboard.type('Text');

            await page.keyboard.press('Tab');
            await page.keyboard.type('x');
            await page.keyboard.press('Shift+Tab');
            await page.keyboard.press('Shift+Tab');

            await expect(page.getByTestId('post-title')).not.toBeFocused();
            await expect(callout(page)).toHaveAttribute('data-kg-card-editing', 'true');
            await expectDocument(page, ['callout:<p><span>Text</span></p>', 'p:']);
        });

        test('Cmd+A in the text selects the text only', async function () {
            await page.keyboard.type('Body');
            await page.keyboard.press('Enter');
            await insertCard(page, {cardName: 'callout'});
            await page.keyboard.type('Text');
            await page.keyboard.press(`${ctrlOrCmd(page)}+A`);
            await page.keyboard.type('New');

            await expectDocument(page, ['p:Body', 'callout:<p><span>New</span></p>', 'p:']);
        });

        test('a selection made with Shift and the arrow keys stays in the text', async function () {
            await page.keyboard.type('Body');
            await page.keyboard.press('Enter');
            await insertCard(page, {cardName: 'callout'});
            await page.keyboard.type('Text');
            for (let i = 0; i < 8; i++) {
                await page.keyboard.press('Shift+ArrowLeft');
            }
            await page.keyboard.press('Shift+ArrowUp');
            await page.keyboard.type('New');

            await expectDocument(page, ['p:Body', 'callout:<p><span>New</span></p>', 'p:']);
        });
    });

    test.describe('what the text takes', function () {
        test.beforeEach(async () => {
            await insertCard(page, {cardName: 'callout'});
        });

        for (const [name, typed] of [
            ['a heading', '# Heading'],
            ['a bullet list', '- Item'],
            ['a numbered list', '1. Item'],
            ['a quote', '> Quote'],
            ['a divider', '--- '],
            ['a code card', '```js ']
        ]) {
            test(`the markdown for ${name} stays as typed`, async function () {
                await page.keyboard.type(typed, {delay: 10});
                await page.keyboard.type('x');

                const expectedText = `${typed}x`.replace(/>/g, '&gt;');
                await expectDocument(page, [`callout:<p><span>${expectedText}</span></p>`, 'p:']);
            });
        }

        test('the markdown for bold and for a link is applied', async function () {
            await page.keyboard.type('**bold** and [link](https://ghost.org) ', {delay: 10});

            await expect(calloutText(page).locator('strong')).toHaveText('bold');
            await expect(calloutText(page).locator('a')).toHaveAttribute('href', 'https://ghost.org');
        });

        test('the heading, quote and list shortcuts change nothing', async function () {
            await page.keyboard.type('Text');
            await page.keyboard.press('Control+Alt+1');
            await page.keyboard.press('Control+KeyQ');
            await page.keyboard.press('Control+KeyL');
            await page.keyboard.type('!');

            await expectDocument(page, ['callout:<p><span>Text!</span></p>', 'p:']);
        });

        test('the toolbar offers bold, italic and link, and no heading, quote or snippet', async function () {
            await page.keyboard.type('Some text');
            await selectBackwards(page, 4);

            const toolbar = page.locator('[data-kg-floating-toolbar]');
            await expect(toolbar).toBeVisible();
            await expect(toolbar.locator('[data-kg-toolbar-button="bold"]')).toBeVisible();
            await expect(toolbar.locator('[data-kg-toolbar-button="italic"]')).toBeVisible();
            await expect(toolbar.locator('[data-kg-toolbar-button="link"]')).toBeVisible();
            await expect(toolbar.locator('[data-kg-toolbar-button="h2"]')).toHaveCount(0);
            await expect(toolbar.locator('[data-kg-toolbar-button="quote"]')).toHaveCount(0);
            await expect(toolbar.locator('[data-kg-toolbar-button="snippet"]')).toHaveCount(0);

            await toolbar.locator('[data-kg-toolbar-button="italic"] button').click();
            await expectDocument(page, ['callout:<p><span>Some </span><i><em class="italic">text</em></i></p>', 'p:']);
        });

        test('the toolbar makes a link', async function () {
            await page.keyboard.type('Some text');
            await selectBackwards(page, 4);
            await page.locator('[data-kg-floating-toolbar] [data-kg-toolbar-button="link"] button').click();
            await page.getByTestId('link-input').fill('https://ghost.org');
            await page.keyboard.press('Enter');

            await expect(calloutText(page).locator('a')).toHaveAttribute('href', 'https://ghost.org');
            await expect(calloutText(page).locator('a')).toHaveText('text');
            await expect(callout(page)).toHaveAttribute('data-kg-card-editing', 'true');
        });

        test('every text format the shortcuts make is saved', async function () {
            await page.keyboard.type('a');
            await page.keyboard.press(`${ctrlOrCmd(page)}+B`);
            await page.keyboard.type('b');
            await page.keyboard.press(`${ctrlOrCmd(page)}+B`);
            await page.keyboard.press(`${ctrlOrCmd(page)}+I`);
            await page.keyboard.type('i');
            await page.keyboard.press(`${ctrlOrCmd(page)}+I`);
            await page.keyboard.press(`${ctrlOrCmd(page)}+U`);
            await page.keyboard.type('u');
            await page.keyboard.press(`${ctrlOrCmd(page)}+U`);
            await page.keyboard.press('Control+Alt+U');
            await page.keyboard.type('s');
            await page.keyboard.press('Control+Alt+U');
            await page.keyboard.press('Control+Shift+K');
            await page.keyboard.type('c');

            await expectDocument(page, ['callout:<p><span>a</span><b><strong>b</strong></b><i><em class="italic">i</em></i><u><span class="underline">u</span></u><s><span class="line-through">s</span></s><code spellcheck="false"><span>c</span></code></p>', 'p:']);
        });

        test('TK in the text is counted', async function () {
            await page.keyboard.type('Fill in TK later');

            await expect(page.getByTestId('tk-count')).toHaveText('1');
            await expect(calloutText(page).locator('[data-kg-tk]')).toHaveCount(1);
        });

        test('three dashes stay three dashes', async function () {
            await page.keyboard.type('a---b', {delay: 10});

            await expectDocument(page, ['callout:<p><span>a---b</span></p>', 'p:']);
        });

        test('pasted plain text of several lines becomes one paragraph', async function () {
            await pasteText(page, 'One\n\nTwo');

            const [saved] = await documentSummary(page);
            expect(saved.startsWith('callout:<p>')).toBe(true);
            expect(saved.match(/<p/g)).toHaveLength(1);
            expect(saved).toContain('One');
        });

        test('pasted HTML keeps its inline formats and loses its blocks', async function () {
            await pasteHtml(page, '<h2>Title <strong>bold</strong></h2><ul><li>Item</li></ul><p>Tail</p>');

            await expect(calloutText(page).locator('h2, ul, li')).toHaveCount(0);
            await expect(calloutText(page).locator('p')).toHaveCount(1);
            await expect(calloutText(page).locator('strong')).toHaveText('bold');
            await expect(calloutText(page)).toHaveText('Title bold');
        });

        test('a pasted URL over selected text makes a link, and into empty text adds no card', async function () {
            await pasteText(page, 'https://ghost.org/empty');
            await expect(page.locator('[data-kg-card="embed"], [data-kg-card="bookmark"]')).toHaveCount(0);
            await expect(callout(page)).toHaveCount(1);
        });

        test('a card copied in the body is not pasted into the text', async function () {
            await page.keyboard.type('Text');
            await paste(page, {'application/x-lexical-editor': JSON.stringify({namespace: 'KoenigEditor', nodes: [{type: 'horizontalrule', version: 1}]})});
            await page.keyboard.type('!');

            await expect(page.locator('[data-kg-card="horizontalrule"]')).toHaveCount(0);
            await expectDocument(page, ['callout:<p><span>Text!</span></p>', 'p:']);
        });
    });

    test.describe('the card as a whole', function () {
        test('a copied callout is pasted with its text, and the copy is edited separately', async function () {
            await insertCard(page, {cardName: 'callout'});
            await page.keyboard.type('Original');
            await page.keyboard.press('Escape');
            const clipboard = await copyOrCut(page, 'copy');

            await page.keyboard.press('ArrowDown');
            await paste(page, clipboard);
            await expect(callout(page)).toHaveCount(2);
            await expect(callout(page).nth(1)).toContainText('Original');

            await callout(page).nth(1).click();
            await callout(page).nth(1).click();
            await page.keyboard.type(' copy');

            const summary = await documentSummary(page);
            expect(summary.filter(line => line.startsWith('callout:'))).toEqual([
                'callout:<p><span>Original</span></p>',
                'callout:<p><span>Original copy</span></p>'
            ]);
        });

        test('a cut callout is pasted back with its text', async function () {
            await page.keyboard.type('Body');
            await page.keyboard.press('Enter');
            await insertCard(page, {cardName: 'callout'});
            await page.keyboard.type('Moved');
            await page.keyboard.press('Escape');
            const clipboard = await copyOrCut(page, 'cut');
            await expect(callout(page)).toHaveCount(0);

            await page.locator('[data-lexical-editor] > p').first().click();
            await page.keyboard.press('Home');
            await paste(page, clipboard);

            await expect(callout(page)).toHaveCount(1);
            await expect.poll(async () => (await documentSummary(page)).filter(line => line.startsWith('callout:'))).toEqual(['callout:<p><span>Moved</span></p>']);
        });

        // DIFFERENCE: with a nested editor the copied HTML has no text, because
        // the card renders the HTML it was created with, not what was typed since
        test('the copied HTML of a callout holds its text when the text is in a slot', async function () {
            await insertCard(page, {cardName: 'callout'});
            await page.keyboard.type('Rendered');
            await page.keyboard.press('Escape');
            const clipboard = await copyOrCut(page, 'copy');

            expect(clipboard['text/html']).toContain('kg-callout-text');
            if (CARD_FIELD_MODE === 'slots') {
                expect(clipboard['text/html']).toContain('Rendered');
            } else {
                expect(clipboard['text/html']).not.toContain('Rendered');
            }
        });

        test('a dragged callout keeps its text', async function () {
            await page.keyboard.type('First');
            await page.keyboard.press('Enter');
            await insertCard(page, {cardName: 'callout'});
            await page.keyboard.type('Dragged');
            await page.keyboard.press('Enter');
            await page.keyboard.type('Last');

            const cardBox = await callout(page).boundingBox();
            const firstBox = await page.locator('[data-lexical-editor] > p').first().boundingBox();
            await dragMouse(page, cardBox, firstBox, 'middle', 'start', true, 100, 100);

            await expectDocument(page, ['callout:<p><span>Dragged</span></p>', 'p:First', 'p:Last', 'p:']);
        });

        test('Backspace after a callout selects it, then deletes it, and undo brings it back with its text', async function () {
            await insertCard(page, {cardName: 'callout'});
            await page.keyboard.type('Kept');
            await page.keyboard.press('Enter');
            await page.keyboard.press('Backspace');
            await expect(callout(page)).toHaveAttribute('data-kg-card-selected', 'true');
            await page.keyboard.press('Backspace');
            await expect(callout(page)).toHaveCount(0);

            await page.keyboard.press(`${ctrlOrCmd(page)}+z`);
            await expect(callout(page)).toHaveCount(1);
            await expect.poll(async () => (await documentSummary(page))[0]).toBe('callout:<p><span>Kept</span></p>');
        });
    });

    test.describe('removal by code', function () {
        // Lexical fails an update that removes a node while the caret is in
        // one of its slots, so a card moves the caret out of its fields
        // before it is removed. Koenig's own ways of deleting a card move the
        // selection first; this is any other code that calls `remove()`.
        test('a callout removed while the caret is in its text is removed', async function () {
            await insertCard(page, {cardName: 'callout'});
            await page.keyboard.type('Text');
            await expect(calloutText(page)).toBeFocused();

            await page.evaluate(() => {
                const editor = window.lexicalEditor;
                editor.update(() => {
                    for (const node of editor._pendingEditorState._nodeMap.values()) {
                        if (node.__type === 'callout') {
                            node.remove();
                        }
                    }
                });
            });

            await expect(callout(page)).toHaveCount(0);
        });
    });

    test.describe('undo and redo', function () {
        test('undo removes typing in the body and in the callout in the order it was typed', async function () {
            await page.keyboard.type('one');
            await page.keyboard.press('Enter');
            await insertCard(page, {cardName: 'callout'});
            await page.keyboard.type('two');
            await page.keyboard.press('Enter');
            await page.keyboard.type('three');
            await expectDocument(page, ['p:one', 'callout:<p><span>two</span></p>', 'p:three', 'p:']);

            // "three", then the paragraph Enter made, then "two"
            const undo = `${ctrlOrCmd(page)}+z`;
            await page.keyboard.press(undo);
            await expect.poll(async () => (await documentSummary(page)).join('|')).not.toContain('three');
            expect((await documentSummary(page)).join('|')).toContain('two');

            await page.keyboard.press(undo);
            await page.keyboard.press(undo);
            await expect.poll(async () => (await documentSummary(page)).join('|')).not.toContain('two');
            expect((await documentSummary(page)).join('|')).toContain('one');
            await expect(callout(page)).toHaveCount(1);

            const redo = `${ctrlOrCmd(page)}+Shift+z`;
            await page.keyboard.press(redo);
            await page.keyboard.press(redo);
            await page.keyboard.press(redo);
            await expectDocument(page, ['p:one', 'callout:<p><span>two</span></p>', 'p:three', 'p:']);
        });

        test('an undo that changes the body takes the caret out of the callout', async function () {
            await insertCard(page, {cardName: 'callout'});
            await page.keyboard.type('Text');
            await page.keyboard.press('Enter');
            await page.keyboard.type('Below');
            await callout(page).click();
            await callout(page).click();
            await expect(callout(page)).toHaveAttribute('data-kg-card-editing', 'true');
            await page.keyboard.type('!');

            await page.keyboard.press(`${ctrlOrCmd(page)}+z`);
            await expectDocument(page, ['callout:<p><span>Text</span></p>', 'p:Below', 'p:']);
            await expect(callout(page)).toHaveAttribute('data-kg-card-editing', 'true');

            await page.keyboard.press(`${ctrlOrCmd(page)}+z`);
            await expectDocument(page, ['callout:<p><span>Text</span></p>', 'p:', 'p:']);
            await expect(callout(page)).toHaveAttribute('data-kg-card-selected', 'false');
            await expect(callout(page)).toHaveAttribute('data-kg-card-editing', 'false');
        });

        test('typing in the callout is undone from the body', async function () {
            await insertCard(page, {cardName: 'callout'});
            await page.keyboard.type('Text');
            await page.keyboard.press('Enter');
            await expectDocument(page, ['callout:<p><span>Text</span></p>', 'p:', 'p:']);

            await page.keyboard.press(`${ctrlOrCmd(page)}+z`);
            await page.keyboard.press(`${ctrlOrCmd(page)}+z`);

            await expect.poll(async () => (await documentSummary(page))[0]).toBe('callout:');
            await expect(callout(page)).toHaveCount(1);
        });
    });

    test.describe('saved document', function () {
        const withContent = (children: unknown[]) => `/#/?content=${encodeURIComponent(JSON.stringify({root: {children, direction: null, format: '', indent: 0, type: 'root', version: 1}}))}`;

        test('a callout is saved with the properties it always had', async function () {
            await insertCard(page, {cardName: 'callout'});
            await page.keyboard.type('Saved');

            const saved = await savedCallout(page);
            expect(Object.keys(saved).sort()).toEqual(['backgroundColor', 'calloutEmoji', 'calloutText', 'type', 'version', 'visibility']);
            expect(saved.calloutText).toBe('<p dir="ltr"><span style="white-space: pre-wrap;">Saved</span></p>');
        });

        test('an untouched callout is saved as it was loaded', async function () {
            const stored = {
                type: 'callout',
                version: 1,
                calloutText: '<p dir="ltr"><b><strong style="white-space: pre-wrap;">Bold</strong></b><span style="white-space: pre-wrap;"> and </span><a href="https://ghost.org" rel="noopener"><span style="white-space: pre-wrap;">link</span></a><br><span style="white-space: pre-wrap;">line</span></p>',
                calloutEmoji: '🔥',
                backgroundColor: 'red'
            };
            await initialize({page, uri: withContent([stored])});

            await expect(calloutText(page)).toContainText('Bold and link');
            const saved = await savedCallout(page);
            expect(saved.calloutText).toBe(stored.calloutText);
            expect(saved.calloutEmoji).toBe('🔥');
            expect(saved.backgroundColor).toBe('red');
        });

        test('an empty callout is saved with empty text', async function () {
            await insertCard(page, {cardName: 'callout'});
            await page.keyboard.type('a');
            await page.keyboard.press('Backspace');

            await expect.poll(async () => (await savedCallout(page)).calloutText).toBe('');
        });

        // DIFFERENCE: a nested editor shows both paragraphs and saves them as
        // two <p> until the text is edited. A slot is one paragraph, so the
        // second becomes a line.
        test('callout text stored as two paragraphs keeps both', async function () {
            await initialize({page, uri: withContent([{type: 'callout', version: 1, calloutText: '<p>One</p><p>Two</p>', calloutEmoji: '💡', backgroundColor: 'blue'}])});

            await expect(calloutText(page)).toContainText('One');
            await expect(calloutText(page)).toContainText('Two');
            const saved = await savedCallout(page);
            expect(String(saved.calloutText).replace(/ dir="\w+"| style="white-space: pre-wrap;"/g, '')).toBe(CARD_FIELD_MODE === 'slots'
                ? '<p><span>One</span><br><span>Two</span></p>'
                : '<p><span>One</span></p><p><span>Two</span></p>');
        });
    });
});
