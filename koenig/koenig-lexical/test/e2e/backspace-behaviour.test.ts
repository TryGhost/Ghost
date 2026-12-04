import {assertHTML, ctrlOrCmd, focusEditor, html, initialize, selectBackwards} from '../utils/e2e';
import {test} from '@playwright/test';

const LINK = '<a href="https://example.com/" rel="noreferrer" dir="ltr"><span data-lexical-text="true">Link</span></a>';
const CARD = `
    <div data-lexical-decorator="true" contenteditable="false">
        <div data-kg-card-editing="false" data-kg-card-selected="false" data-kg-card="horizontalrule">
            <hr>
        </div>
    </div>
`;

test.describe('Backspace at the start of a block that starts with a link', async () => {
    let page;

    test.beforeAll(async ({browser}) => {
        page = await browser.newPage();
    });

    test.beforeEach(async () => {
        await initialize({page, uri: '/#/?content=false&searchLinks=false'});
    });

    test.afterAll(async () => {
        await page.close();
    });

    // Types `${prefix}Link text` with "Link" linked, then puts the caret
    // before "Link"
    async function typeBlockStartingWithLink(prefix, {aside = false} = {}) {
        await page.keyboard.type(`${prefix}Link`);
        if (aside) {
            await page.keyboard.press('Control+q');
        }
        await selectBackwards(page, 4);
        await page.keyboard.press(`${ctrlOrCmd(page)}+K`);
        await page.getByTestId('link-input').fill('https://example.com/');
        await page.keyboard.press('Enter');
        await page.waitForSelector('[data-lexical-editor] a');
        await page.keyboard.press('ArrowRight');
        await page.keyboard.type(' text');
        for (let i = 0; i < ' text'.length + 'Link'.length; i++) {
            await page.keyboard.press('ArrowLeft');
        }
        // Lexical reads a caret move when Chrome reports it with
        // selectionchange, which can come after a key pressed straight away
        await page.waitForTimeout(50);
    }

    test.describe('after a paragraph', function () {
        test.beforeEach(async () => {
            await focusEditor(page);
            await page.keyboard.type('First');
            await page.keyboard.press('Enter');
        });

        test('merges a paragraph into the paragraph before', async function () {
            await typeBlockStartingWithLink('');
            await page.keyboard.press('Backspace');

            await assertHTML(page, html`
                <p dir="ltr"><span data-lexical-text="true">First</span>${LINK}<span data-lexical-text="true"> text</span></p>
            `);
        });

        test('turns a quote into a paragraph', async function () {
            await typeBlockStartingWithLink('> ');
            await page.keyboard.press('Backspace');

            await assertHTML(page, html`
                <p dir="ltr"><span data-lexical-text="true">First</span></p>
                <p dir="ltr">${LINK}<span data-lexical-text="true"> text</span></p>
            `);
        });

        test('turns an aside into a paragraph', async function () {
            await typeBlockStartingWithLink('> ', {aside: true});
            await page.keyboard.press('Backspace');

            await assertHTML(page, html`
                <p dir="ltr"><span data-lexical-text="true">First</span></p>
                <p dir="ltr">${LINK}<span data-lexical-text="true"> text</span></p>
            `);
        });

        test('turns a list item into a paragraph', async function () {
            await typeBlockStartingWithLink('- ');
            await page.keyboard.press('Backspace');

            await assertHTML(page, html`
                <p dir="ltr"><span data-lexical-text="true">First</span></p>
                <p dir="ltr">${LINK}<span data-lexical-text="true"> text</span></p>
            `);
        });
    });

    test.describe('after a card', function () {
        test.beforeEach(async () => {
            await focusEditor(page);
            await page.keyboard.type('---');
        });

        test('removes the card and keeps the caret in the paragraph', async function () {
            await typeBlockStartingWithLink('');
            await page.keyboard.press('Backspace');
            await page.keyboard.type('X');

            await assertHTML(page, html`
                <p dir="ltr"><span data-lexical-text="true">X</span>${LINK}<span data-lexical-text="true"> text</span></p>
            `);
        });

        test('turns a quote into a paragraph and keeps the card', async function () {
            await typeBlockStartingWithLink('> ');
            await page.keyboard.press('Backspace');

            await assertHTML(page, html`
                ${CARD}
                <p dir="ltr">${LINK}<span data-lexical-text="true"> text</span></p>
            `);
        });

        test('turns a list item into a paragraph and keeps the card', async function () {
            await typeBlockStartingWithLink('- ');
            await page.keyboard.press('Backspace');

            await assertHTML(page, html`
                ${CARD}
                <p dir="ltr">${LINK}<span data-lexical-text="true"> text</span></p>
            `);
        });
    });
});
