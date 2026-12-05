import {assertHTML, focusEditor, html, initialize, waitForSelectionRead} from '../../utils/e2e';
import {test} from '@playwright/test';
import type {Page} from '@playwright/test';

async function typeQuoteAndMoveToStart(page: Page, text: string) {
    await page.keyboard.type(`> ${text}`);
    for (let i = 0; i < text.length; i++) {
        await page.keyboard.press('ArrowLeft');
    }
    await waitForSelectionRead(page);
}

test.describe('Text transforms > Lists', async () => {
    let page: Page;

    test.beforeAll(async ({browser}) => {
        page = await browser.newPage();
    });

    test.beforeEach(async () => {
        await initialize({page});
    });

    test.afterAll(async () => {
        await page.close();
    });

    test.describe('on quotes', function () {
        test('"- " at beginning of quote converts it to a bulleted list', async function () {
            await focusEditor(page);
            await typeQuoteAndMoveToStart(page, 'Quoted');

            await page.keyboard.type('- ');

            await assertHTML(page, html`
                <ul>
                    <li value="1"><span data-lexical-text="true">Quoted</span></li>
                </ul>
            `);

            // the caret stays at the start of the text
            await page.keyboard.type('Now ');
            await assertHTML(page, html`
                <ul>
                    <li value="1"><span data-lexical-text="true">Now Quoted</span></li>
                </ul>
            `);
        });

        test('"1. " at beginning of quote converts it to a numbered list', async function () {
            await focusEditor(page);
            await typeQuoteAndMoveToStart(page, 'Quoted');

            await page.keyboard.type('1. ');

            await assertHTML(page, html`
                <ol>
                    <li value="1"><span data-lexical-text="true">Quoted</span></li>
                </ol>
            `);
        });

        test('"- " at beginning of quote after a bulleted list adds it to the list', async function () {
            await focusEditor(page);
            await page.keyboard.type('- First');
            await page.keyboard.press('Enter');
            await page.keyboard.press('Enter');
            await typeQuoteAndMoveToStart(page, 'Quoted');

            await page.keyboard.type('- ');

            await assertHTML(page, html`
                <ul>
                    <li value="1"><span data-lexical-text="true">First</span></li>
                    <li value="2"><span data-lexical-text="true">Quoted</span></li>
                </ul>
            `);
        });

        test('"- " inside quote text stays text', async function () {
            await focusEditor(page);
            await page.keyboard.type('> Quoted - text');

            await assertHTML(page, html`
                <blockquote><span data-lexical-text="true">Quoted - text</span></blockquote>
            `);
        });
    });
});
