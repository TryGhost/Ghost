import {assertHTML, assertSelection, ctrlOrCmd, dragMouse, focusEditor, html, initialize, insertCard} from '../utils/e2e';
import {expect, test} from '@playwright/test';

test.describe('Selection behaviour', async () => {
    let page;

    test.beforeAll(async ({browser}) => {
        page = await browser.newPage();
    });

    test.beforeEach(async () => {
        await initialize({page});
    });

    test.afterAll(async () => {
        await page.close();
    });

    test('can create range selection covering a card', async function () {
        await focusEditor(page);
        await page.keyboard.type('First paragraph');
        await page.keyboard.press('Enter');
        await page.keyboard.type('---');
        await page.keyboard.type('Second paragraph');

        const firstPBoundingBox = await page.locator('p').nth(0).boundingBox();
        const secondPBoundingBox = await page.locator('p').nth(1).boundingBox();

        await dragMouse(page, firstPBoundingBox, secondPBoundingBox, 'start', 'end');

        // make sure we're waiting for any card behaviours to finish
        await page.waitForTimeout(100);

        await assertSelection(page, {
            anchorPath: [0, 0, 0],
            anchorOffset: 0,
            focusPath: [2, 0, 0],
            focusOffset: 16
        });
    });

    test('cards do not show as selected in range selections', async function () {
        await focusEditor(page);
        await page.keyboard.type('First paragraph');
        await page.keyboard.press('Enter');
        await page.keyboard.type('---');
        await page.keyboard.type('Second paragraph');

        const firstPBoundingBox = await page.locator('p').nth(0).boundingBox();
        const secondPBoundingBox = await page.locator('p').nth(1).boundingBox();

        await dragMouse(page, firstPBoundingBox, secondPBoundingBox, 'start', 'end');

        await assertHTML(page, html`
            <p><span data-lexical-text="true">First paragraph</span></p>
            <div data-lexical-decorator="true" contenteditable="false">
                <div data-kg-card-editing="false" data-kg-card-selected="false" data-kg-card="horizontalrule">
                    <hr>
                </div>
            </div>
            <p><span data-lexical-text="true">Second paragraph</span></p>
        `);
    });

    // Chrome's triple click selects a paragraph up to the start of the next one,
    // so typing over it would merge the next paragraph into it
    test('typing over a triple-clicked paragraph leaves the next paragraph alone', async function () {
        await focusEditor(page);
        await page.keyboard.type('First paragraph');
        await page.keyboard.press('Enter');
        await page.keyboard.type('Second paragraph');

        await page.locator('[data-kg="editor"] p').first().click({clickCount: 3});
        // a person types after the browser has reported the selection
        await page.waitForTimeout(100);
        await page.keyboard.type('Replaced');

        await assertHTML(page, html`
            <p><span data-lexical-text="true">Replaced</span></p>
            <p><span data-lexical-text="true">Second paragraph</span></p>
        `);
    });

    test('typing over a triple-clicked paragraph in a card leaves the next paragraph alone', async function () {
        await focusEditor(page);
        await insertCard(page, {cardName: 'toggle'});
        await page.keyboard.type('Heading');
        await page.keyboard.press('Enter');
        // the toggle's heading editor comes first, then its content editor
        const content = page.locator('[data-kg-card="toggle"] [data-lexical-editor]').nth(1);
        await page.keyboard.type('First paragraph');
        await page.keyboard.press('Enter');
        await page.keyboard.type('Second paragraph');

        await content.locator('p').first().click({clickCount: 3});
        await page.waitForTimeout(100);
        await page.keyboard.type('Replaced');

        await expect(content.locator('p')).toHaveText(['Replaced', 'Second paragraph']);
    });

    test.describe('select all - cmd + a', () => {
        test('works with first and end nodes being paragraphs', async function () {
            await focusEditor(page);
            await page.keyboard.type('First paragraph');
            await page.keyboard.press('Enter');
            await page.keyboard.type('---');
            await page.keyboard.type('Second paragraph');

            const modifier = ctrlOrCmd(page);
            await page.keyboard.down(modifier);
            await page.keyboard.press('a');
            await page.keyboard.up(modifier);

            await assertSelection(page, {
                anchorPath: [0, 0, 0],
                anchorOffset: 0,
                focusPath: [2, 0, 0],
                focusOffset: 16
            });
        });

        test('works with first and end nodes being empty paragraphs', async function () {
            await focusEditor(page);
            await page.keyboard.press('Enter');
            await page.keyboard.type('---');

            const modifier = ctrlOrCmd(page);
            await page.keyboard.down(modifier);
            await page.keyboard.press('a');
            await page.keyboard.up(modifier);

            await assertSelection(page, {
                anchorPath: [0],
                anchorOffset: 0,
                focusPath: [2],
                focusOffset: 0
            });
        });

        test('deletes the whole document when it starts and ends with cards', async function () {
            const divider = {type: 'horizontalrule', version: 1};
            const paragraph = {
                type: 'paragraph',
                children: [{type: 'extended-text', text: 'Middle', detail: 0, format: 0, mode: 'normal', style: '', version: 1}],
                direction: 'ltr',
                format: '',
                indent: 0,
                textFormat: 0,
                textStyle: '',
                version: 1
            };
            const content = {root: {type: 'root', children: [divider, paragraph, divider], direction: 'ltr', format: '', indent: 0, version: 1}};
            await initialize({page, uri: `/#/?content=${encodeURIComponent(JSON.stringify(content))}`});
            await focusEditor(page);

            const modifier = ctrlOrCmd(page);
            await page.keyboard.down(modifier);
            await page.keyboard.press('a');
            await page.keyboard.up(modifier);
            await page.keyboard.press('Backspace');

            await assertHTML(page, html`
                <p><br /></p>
            `);
        });

        // Wiping the document leaves the empty paragraph a new document starts
        // with, whatever block came first, so the next text typed isn't a
        // heading, quote or list item (from Lexical 0.50, facebook/lexical#8884)
        const firstBlocks = [
            {name: 'heading', shortcut: '# '},
            {name: 'quote', shortcut: '> '},
            {name: 'list', shortcut: '- '}
        ];
        const wipeKeys = [
            {name: 'Backspace', press: async () => page.keyboard.press('Backspace')},
            {name: 'Delete', press: async () => page.keyboard.press('Delete')},
            {name: 'cut', press: async () => page.keyboard.press(`${ctrlOrCmd(page)}+x`)}
        ];
        for (const firstBlock of firstBlocks) {
            for (const wipeKey of wipeKeys) {
                test(`${wipeKey.name} leaves an empty paragraph when the document starts with a ${firstBlock.name}`, async function () {
                    await focusEditor(page);
                    await page.keyboard.type(`${firstBlock.shortcut}First`);
                    await page.keyboard.press('Enter');
                    await page.keyboard.press('Enter');
                    await page.keyboard.type('Second');

                    await page.keyboard.press(`${ctrlOrCmd(page)}+a`);
                    await wipeKey.press();

                    await assertHTML(page, html`
                        <p><br /></p>
                    `);

                    await page.keyboard.type('Typed');
                    await assertHTML(page, html`
                        <p><span data-lexical-text="true">Typed</span></p>
                    `);
                });
            }
        }

        // // not sure why this is returning 0 for the focus offset.. this test DOES work, but offset should be 3
        // // TODO: may be related to why we don't see text selection while first and last nodes are cards/decorators?
        // //  if we spy on window.selection() we can see that the selection is correct (offset = 3), just not in the test
        // test.only('works with first and end nodes being cards', async function () {
        //     await focusEditor(page);
        //     await page.keyboard.type('``` ');
        //     await page.keyboard.type('Some code');
        //     await page.keyboard.press('Meta+Enter');

        //     await page.keyboard.type('Some text');
        //     await page.keyboard.press('Enter');

        //     await page.keyboard.type('``` ');
        //     await page.keyboard.type('Some code');
        //     await page.keyboard.press('Meta+Enter');

        //     await page.keyboard.down('Meta');
        //     await page.keyboard.press('a');
        //     await page.keyboard.up('Meta');

        //     await assertSelection(page, {
        //         anchorPath: [],
        //         anchorOffset: 0,
        //         focusPath: [],
        //         focusOffset: 0
        //     });
        // });
    });
});
