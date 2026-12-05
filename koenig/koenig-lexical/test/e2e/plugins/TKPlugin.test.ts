import {assertHTML, assertSelection, focusEditor, html, initialize, skipInFirefox} from '../../utils/e2e';
import {expect, test} from '@playwright/test';

test.describe('TK Plugin', async function () {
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

    test.describe('highlights TK nodes', async function () {
        test('highlights a TK node when TK is typed in text', async function () {
            await focusEditor(page);
            await page.keyboard.type('TK');
            await expect(page.getByRole('paragraph').getByText('TK')).toHaveAttribute('data-kg-tk', 'true');
        });

        test('highlights a TK node when TK is typed in text (case insensitive)', async function () {
            await focusEditor(page);
            await page.keyboard.type('tk');
            await expect(page.getByRole('paragraph').getByText('tk')).toHaveAttribute('data-kg-tk', 'true');
        });

        test('highlights a TK when surrounded by symbols', async function () {
            await focusEditor(page);
            await page.keyboard.type('[TK],');
            await expect(page.getByRole('paragraph').getByText('[TK],')).toHaveAttribute('data-kg-tk', 'true');
        });

        test('highlights a TK when TK is repeated', async function () {
            await focusEditor(page);
            await page.keyboard.type('TKTK');
            await expect(page.getByRole('paragraph').getByText('TKTK')).toHaveAttribute('data-kg-tk', 'true');
        });

        test('highlights a TK when TK is repeated (case insensitive)', async function () {
            await focusEditor(page);
            await page.keyboard.type('TkTk');
            await expect(page.getByRole('paragraph').getByText('TkTk')).toHaveAttribute('data-kg-tk', 'true');
        });

        test('does not highlight TK when surrounded by letters', async function () {
            await focusEditor(page);
            await page.keyboard.type('TKtest');
            await expect(page.getByRole('paragraph').getByText('TKtest')).not.toHaveAttribute('data-kg-tk', 'true');
        });

        test('highlights a TK node when TK is typed in a heading', async function () {
            await focusEditor(page);
            await page.keyboard.type('# TK');
            await expect(page.getByRole('heading').getByText('TK')).toHaveAttribute('data-kg-tk', 'true');
        });

        test('highlights a TK node when TK is typed in a list item', async function () {
            await focusEditor(page);
            await page.keyboard.type('- TK');
            await expect(page.getByRole('listitem').getByText('TK')).toHaveAttribute('data-kg-tk', 'true');
        });

        test('changes highlight when TK indicator is hovered', async function () {
            await focusEditor(page);
            await page.keyboard.type('TK');
            await page.getByTestId('tk-indicator').hover();
            await expect(page.getByRole('paragraph').getByText('TK')).toHaveClass('bg-lime-500 dark:bg-lime-800 py-1');
        });

        test('highlights TK nodes following invalid TK text', async function () {
            await focusEditor(page);
            await page.keyboard.type('TKs and TK and [TK]');
            await expect(page.locator('[data-kg-tk="true"]')).toHaveCount(2);
        });

        test('highlights TK when preceded or follow by emdash', async function () {
            await focusEditor(page);
            await page.keyboard.type('First---TK Second---TK---Third TK---Last');

            await assertHTML(page, html`
                <p>
                    <span data-lexical-text="true">First</span>
                    <span data-kg-tk="true" data-lexical-text="true">—TK</span>
                    <span data-lexical-text="true">Second</span>
                    <span data-kg-tk="true" data-lexical-text="true">—TK—</span>
                    <span data-lexical-text="true">Third</span>
                    <span data-kg-tk="true" data-lexical-text="true">TK—</span>
                    <span data-lexical-text="true">Last</span>
                </p>
            `);
        });
    });

    test.describe('indicators', async function () {
        test('creates a TK indicator for each TK node', async function () {
            await focusEditor(page);
            await page.keyboard.type('TK and TK and TK');
            await expect(page.getByTestId('tk-indicator')).toBeVisible();
        });

        test('creates a TK indicator for each parent element with a TK', async function () {
            await focusEditor(page);

            await page.keyboard.type('TK and some text');
            await page.keyboard.press('Enter');
            await page.keyboard.type('TK and some text');
            await page.keyboard.press('Enter');
            await page.keyboard.type('TK and some text');

            await expect(page.getByTestId('tk-indicator')).toHaveCount(3);
        });

        test('creates indicators for TK nodes in a loaded document', async function () {
            const text = (value: string) => ({type: 'extended-text', text: value, detail: 0, format: 0, mode: 'normal', style: '', version: 1});
            const tk = {...text('TK'), type: 'tk'};
            const paragraph = (...children: object[]) => ({type: 'paragraph', children, direction: 'ltr', format: '', indent: 0, textFormat: 0, textStyle: '', version: 1});
            const content = {
                root: {
                    type: 'root',
                    children: [
                        paragraph(text('First '), tk),
                        paragraph(text('No placeholder here')),
                        paragraph(tk, text(' and '), tk)
                    ],
                    direction: 'ltr',
                    format: '',
                    indent: 0,
                    version: 1
                }
            };
            await initialize({page, uri: `/#/?content=${encodeURIComponent(JSON.stringify(content))}`});

            await expect(page.getByTestId('tk-indicator')).toHaveCount(2);
        });

        test('clicking the indicator selects the first TK node in the parent', async function () {
            await focusEditor(page);
            await page.keyboard.type('TK and TK and TK');

            await page.evaluate(() => window.getSelection().toString()).then((selection) => {
                expect(selection).toEqual('');
            });

            await page.getByTestId('tk-indicator').click();

            await page.evaluate(() => window.getSelection().toString()).then((selection) => {
                expect(selection).toEqual('TK');
            });
        });

        test('continuing to click the indicator cycles through the TK nodes in the parent', async function () {
            await focusEditor(page);
            await page.keyboard.type('TK and TK and TK');
            await page.getByTestId('tk-indicator').click();

            // piece 2 in the array is the child node
            await assertSelection(page, {
                anchorPath: [0, 0, 0],
                anchorOffset: 0,
                focusPath: [0, 0, 0],
                focusOffset: 2
            });

            await page.getByTestId('tk-indicator').click();

            await assertSelection(page, {
                anchorPath: [0, 2, 0],
                anchorOffset: 0,
                focusPath: [0, 2, 0],
                focusOffset: 2
            });

            await page.getByTestId('tk-indicator').click();

            await assertSelection(page, {
                anchorPath: [0, 4, 0],
                anchorOffset: 0,
                focusPath: [0, 4, 0],
                focusOffset: 2
            });
        });
    });

    // Types through an input method as Chrome does, composing each step before
    // committing the text
    async function compose(steps: string[]) {
        const cdp = await page.context().newCDPSession(page);
        for (const text of steps) {
            await cdp.send('Input.imeSetComposition', {text, selectionStart: text.length, selectionEnd: text.length});
        }
        await cdp.send('Input.insertText', {text: steps[steps.length - 1]});
        await cdp.detach();
    }

    test.describe('input methods', async function () {
        test.beforeEach(() => {
            skipInFirefox('Composes text through the Chrome DevTools Protocol, which only Chromium has');
        });

        test('keeps a TK highlighted when text is composed after it', async function () {
            await focusEditor(page);
            await page.keyboard.type('Hello TK ');
            await compose(['ｓ', 'す', 'すｓ', 'すｓｈ', 'すし']);

            await expect(page.getByRole('paragraph')).toHaveText('Hello TK すし');
            await expect(page.locator('[data-kg-tk="true"]')).toHaveText('TK');
        });

        test('highlights a TK typed after composed text', async function () {
            await focusEditor(page);
            await compose(['ｓ', 'す', 'すｓ', 'すｓｈ', 'すし']);
            await page.keyboard.type(' TK');

            await expect(page.getByRole('paragraph')).toHaveText('すし TK');
            await expect(page.locator('[data-kg-tk="true"]')).toHaveText('TK');
        });

        test('ends a TK when letters are composed into it', async function () {
            await focusEditor(page);
            await page.keyboard.type('TK');
            await expect(page.locator('[data-kg-tk="true"]')).toHaveText('TK');
            await compose(['a', 'ab']);

            await expect(page.getByRole('paragraph')).toHaveText('TKab');
            await expect(page.locator('[data-kg-tk="true"]')).toHaveCount(0);
        });
    });
});
