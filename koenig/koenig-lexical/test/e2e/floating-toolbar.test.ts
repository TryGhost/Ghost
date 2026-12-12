import path from 'path';
import {assertHTML, ctrlOrCmd, focusEditor, html, initialize, insertCard, selectBackwards} from '../utils/e2e';
import {expect, test} from '@playwright/test';
import {fileURLToPath} from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

test.describe('Floating format toolbar', async () => {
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

    test('appears on text selection', async function () {
        await focusEditor(page);
        await page.keyboard.type('text for selection');

        await expect(await page.locator('[data-kg-floating-toolbar]')).toHaveCount(0);

        await selectBackwards(page, 'for selection'.length);

        expect(await page.locator('[data-kg-floating-toolbar]')).not.toBeNull();
    });

    test('appears on paragraph selection', async function () {
        await focusEditor(page);
        await expect(await page.locator('[data-kg-floating-toolbar]')).toHaveCount(0);
        await test.step('Insert paragraphs', async () => {
            await page.keyboard.type('paragraph for selection');
            await page.keyboard.press('Shift+Enter');
            await page.keyboard.type('paragraph for selection');
            await page.keyboard.press('Shift+Enter');
            await page.keyboard.type('paragraph for selection');
        });

        await test.step('Move cursor to the end of first paragraph', async () => {
            await page.keyboard.press('ArrowUp');
            await page.keyboard.press('ArrowUp');
        });

        await test.step('Select paragraphs', async () => {
            await page.keyboard.down('Shift');
            await page.keyboard.press('ArrowRight');
            await page.keyboard.press('ArrowDown');
            await page.keyboard.press('ArrowDown');
            await page.keyboard.up('Shift');
        });

        await expect(await page.locator('[data-kg-floating-toolbar]')).toBeVisible();
    });

    test('disappears on selection removal', async function () {
        await focusEditor(page);
        await page.keyboard.type('text for selection');
        await selectBackwards(page, 1);

        expect(await page.locator('[data-kg-floating-toolbar]')).not.toBeNull();

        await page.keyboard.press('ArrowRight');

        await expect(await page.locator('[data-kg-floating-toolbar]')).toHaveCount(0);
    });

    test.describe('positioning', function () {
        const TEXT = 'one two three four five six seven eight nine ten eleven twelve';

        async function getTextRect(text) {
            return page.evaluate((searchText) => {
                const textNode = document.querySelector('.koenig-lexical [data-lexical-text]').firstChild;
                const start = textNode.textContent.indexOf(searchText);
                const range = document.createRange();
                range.setStart(textNode, start);
                range.setEnd(textNode, start + searchText.length);
                const {left, right, top, bottom} = range.getBoundingClientRect();
                return {left, right, top, bottom};
            }, text);
        }

        async function expectToolbarCenteredOnSelection() {
            await expect(page.locator('[data-kg-floating-toolbar]')).toHaveCSS('opacity', '1');

            const {selectionCenter, toolbarCenter} = await page.evaluate(() => {
                const selectionRect = window.getSelection().getRangeAt(0).getBoundingClientRect();
                const toolbarRect = document.querySelector('[data-kg-floating-toolbar]').getBoundingClientRect();
                return {
                    selectionCenter: selectionRect.left + selectionRect.width / 2,
                    toolbarCenter: toolbarRect.left + toolbarRect.width / 2
                };
            });

            expect(Math.abs(toolbarCenter - selectionCenter)).toBeLessThan(2);
        }

        test('centers over drag selection', async function () {
            await focusEditor(page);
            await page.keyboard.type(TEXT);

            const startRect = await getTextRect('six');
            const endRect = await getTextRect('eight');
            const y = (startRect.top + startRect.bottom) / 2;

            await page.mouse.move(startRect.left + 1, y);
            await page.mouse.down();
            await page.mouse.move(endRect.right - 1, y, {steps: 10});
            await page.mouse.up();

            await expectToolbarCenteredOnSelection();
        });

        test('centers over keyboard selection', async function () {
            await focusEditor(page);
            await page.keyboard.type(TEXT);
            await page.keyboard.press('End');
            for (let i = 0; i < ' nine ten eleven twelve'.length; i++) {
                await page.keyboard.press('ArrowLeft');
            }
            // extend in two steps so the toolbar mounts before the selection is complete
            await selectBackwards(page, 1);
            await selectBackwards(page, 'six seven eight'.length - 1);

            // toolbar reveals after the mouse moves past a threshold
            await page.mouse.move(10, 10);
            await page.waitForTimeout(50);
            await page.mouse.move(50, 50);

            await expectToolbarCenteredOnSelection();
        });
    });

    test.describe('touch selection', function () {
        const TEXT = 'one two three four five';

        async function touchEnd() {
            await page.evaluate(() => {
                document.querySelector('.koenig-lexical [data-lexical-text]')
                    .dispatchEvent(new Event('touchend', {bubbles: true}));
            });
        }

        // what follows the touch must stay inside the touch window however slow the
        // runner is, so hold the page's Date.now still; timers keep running
        async function withFrozenClock(run) {
            await page.evaluate(() => {
                const now = Date.now();
                window.__realDateNow = Date.now;
                Date.now = () => now;
            });

            try {
                await run();
            } finally {
                await page.evaluate(() => {
                    Date.now = window.__realDateNow;
                    delete window.__realDateNow;
                });
            }
        }

        test('stays hidden after a keyboard selection', async function () {
            await focusEditor(page);
            await page.keyboard.type(TEXT);
            await selectBackwards(page, 'five'.length);

            await expect(page.locator('[data-kg-floating-toolbar]')).toHaveCSS('opacity', '0');
        });

        test('appears when the selection arrives after touchend', async function () {
            await focusEditor(page);
            await page.keyboard.type(TEXT);

            await withFrozenClock(async () => {
                // iOS double-tap: the touch ends first, the word selection follows
                await touchEnd();
                await selectBackwards(page, 'five'.length);

                await expect(page.locator('[data-kg-floating-toolbar]')).toHaveCSS('opacity', '1');
            });
        });

        test('waits for mouseup on a mouse selection that follows a touch', async function () {
            await focusEditor(page);
            await page.keyboard.type(TEXT);

            const {left, right, y} = await page.evaluate(() => {
                const textNode = document.querySelector('.koenig-lexical [data-lexical-text]').firstChild;
                const start = textNode.textContent.indexOf('two');
                const range = document.createRange();
                range.setStart(textNode, start);
                range.setEnd(textNode, start + 'two three'.length);
                const rect = range.getBoundingClientRect();
                return {left: rect.left, right: rect.right, y: (rect.top + rect.bottom) / 2};
            });

            const toolbar = page.locator('[data-kg-floating-toolbar]');

            // with the clock frozen the touch never expires, so only the mouse
            // pointerdown can stop the drag from revealing the toolbar early
            await withFrozenClock(async () => {
                await touchEnd();
                await page.mouse.move(left + 1, y);
                await page.mouse.down();
                await page.mouse.move(right - 1, y, {steps: 5});

                await expect(toolbar).toHaveCSS('opacity', '0');

                await page.mouse.up();
                await expect(toolbar).toHaveCSS('opacity', '1');
            });
        });
    });

    test.describe('buttons', function () {
        const BASIC_TOGGLES = [{
            button: 'bold',
            html: html`
                <p dir="ltr">
                    <span data-lexical-text="true">text for </span>
                    <strong data-lexical-text="true">selection</strong>
                </p>
            `
        }, {
            button: 'italic',
            html: html`
                <p dir="ltr">
                    <span data-lexical-text="true">text for </span>
                    <em class="italic" data-lexical-text="true">selection</em>
                </p>
            `
        }, {
            button: 'h2',
            html: html`
                <h2 dir="ltr"><span data-lexical-text="true">text for selection</span></h2>
            `
        }, {
            button: 'h3',
            html: html`
                <h3 dir="ltr"><span data-lexical-text="true">text for selection</span></h3>
            `
        }];

        BASIC_TOGGLES.forEach((testCase) => {
            test(`toggles ${testCase.button}`, async function () {
                await focusEditor(page);
                await page.keyboard.type('text for selection');

                await assertHTML(page, html`<p dir="ltr"><span data-lexical-text="true">text for selection</span></p>`);

                await selectBackwards(page, 'selection'.length);

                const buttonSelector = `[data-kg-floating-toolbar] [data-kg-toolbar-button="${testCase.button}"] button`;
                await page.click(buttonSelector);

                await assertHTML(page, testCase.html);

                expect(await page.$eval(buttonSelector, e => e.dataset.kgActive)).toEqual('true');

                await page.click(buttonSelector);

                await assertHTML(page, html`<p dir="ltr"><span data-lexical-text="true">text for selection</span></p>`);
                expect(await page.$eval(buttonSelector, e => e.dataset.kgActive)).toEqual('false');
            });
        });

        test('toggles h4 to h2', async function () {
            await focusEditor(page);
            await page.keyboard.type('#### header for selection');

            await assertHTML(page, html`<h4 dir="ltr"><span data-lexical-text="true">header for selection</span></h4>`);

            await selectBackwards(page, 'selection'.length);

            const buttonSelector = `[data-kg-floating-toolbar] [data-kg-toolbar-button="h2"] button`;
            await page.click(buttonSelector);

            await assertHTML(page, html`
                <h2 dir="ltr"><span data-lexical-text="true">header for selection</span></h2>
            `);

            expect(await page.$eval(buttonSelector, e => e.dataset.kgActive)).toEqual('true');

            await page.click(buttonSelector);

            await assertHTML(page, html`<p dir="ltr"><span data-lexical-text="true">header for selection</span></p>`);
            expect(await page.$eval(buttonSelector, e => e.dataset.kgActive)).toEqual('false');
        });

        test('toggles h4 to h3', async function () {
            await focusEditor(page);
            await page.keyboard.type('#### header for selection');

            await assertHTML(page, html`<h4 dir="ltr"><span data-lexical-text="true">header for selection</span></h4>`);

            await selectBackwards(page, 'selection'.length);

            const buttonSelector = `[data-kg-floating-toolbar] [data-kg-toolbar-button="h3"] button`;
            await page.click(buttonSelector);

            await assertHTML(page, html`
                <h3 dir="ltr"><span data-lexical-text="true">header for selection</span></h3>
            `);

            expect(await page.$eval(buttonSelector, e => e.dataset.kgActive)).toEqual('true');

            await page.click(buttonSelector);

            await assertHTML(page, html`<p dir="ltr"><span data-lexical-text="true">header for selection</span></p>`);
            expect(await page.$eval(buttonSelector, e => e.dataset.kgActive)).toEqual('false');
        });

        test('cycles through quote styles', async function () {
            await focusEditor(page);
            await page.keyboard.type('quote text');

            await selectBackwards(page, 1);

            const buttonSelector = `[data-kg-floating-toolbar] [data-kg-toolbar-button="quote"] button`;
            await page.click(buttonSelector);

            await assertHTML(page, html`
                <blockquote dir="ltr">
                    <span data-lexical-text="true">quote text</span>
                </blockquote>
            `);
            expect(await page.$eval(buttonSelector, e => e.dataset.kgActive)).toEqual('true');

            await page.click(buttonSelector);

            await assertHTML(page, html`
                <aside dir="ltr">
                    <span data-lexical-text="true">quote text</span>
                </aside>
            `);
            expect(await page.$eval(buttonSelector, e => e.dataset.kgActive)).toEqual('true');

            await page.click(buttonSelector);

            await assertHTML(page, html`<p dir="ltr"><span data-lexical-text="true">quote text</span></p>`);
            expect(await page.$eval(buttonSelector, e => e.dataset.kgActive)).toEqual('false');
        });

        test('can create link (with search)', async function () {
            await focusEditor(page);
            await page.keyboard.type('link');

            await assertHTML(page, html`
                <p dir="ltr">
                    <span data-lexical-text="true">link</span>
                </p>
            `);

            await selectBackwards(page, 4);

            const buttonSelector = `[data-kg-floating-toolbar] [data-kg-toolbar-button="link"] button`;

            // Add the link
            await page.click(buttonSelector);
            await expect(page.getByTestId('link-input')).toBeVisible();
            await expect(page.getByTestId('link-input')).toBeFocused();
            await page.keyboard.type('https://ghost.org/', {delay: 10});
            await page.keyboard.press('Enter');
            await expect(page.locator('[data-kg-floating-toolbar]')).not.toBeVisible();

            await assertHTML(page, html`
                <p dir="ltr">
                    <a href="https://ghost.org/" rel="noreferrer" dir="ltr">
                       <span data-lexical-text="true">link</span>
                    </a>
                </p>
            `);

            // TODO: assert link is not selected

            // Edit the link
            await selectBackwards(page, 4);
            await page.click(buttonSelector);
            await expect(page.getByTestId('link-input')).toHaveValue('https://ghost.org/');
        });

        test('can create link (without search)', async function () {
            await initialize({page, uri: '/#/?content=false&searchLinks=false'});
            await focusEditor(page);
            await page.keyboard.type('link');

            await assertHTML(page, html`
                <p dir="ltr">
                    <span data-lexical-text="true">link</span>
                </p>
            `);

            await selectBackwards(page, 4);

            const buttonSelector = `[data-kg-floating-toolbar] [data-kg-toolbar-button="link"] button`;
            await page.click(buttonSelector);
            await page.waitForSelector('[data-testid="link-input"]');
            await page.getByTestId('link-input').fill('https://ghost.org/');
            await page.keyboard.press('Enter');

            await assertHTML(page, html`
                <p dir="ltr">
                    <a href="https://ghost.org/" rel="noreferrer" dir="ltr">
                       <span data-lexical-text="true">link</span>
                    </a>
                </p>
            `);

            await selectBackwards(page, 4);
            await page.click(buttonSelector);
            await page.waitForSelector('[data-testid="link-input"]');
            await page.getByTestId('link-input').fill('');
            await page.keyboard.press('Enter');

            await assertHTML(page, html`
                <p dir="ltr"><span data-lexical-text="true">link</span></p>
            `);
        });
    });

    test.describe('with cards', function () {
        test('toggles all text when text+hr cards are selected', async function () {
            await focusEditor(page);
            await page.keyboard.type('First paragraph');
            await page.keyboard.press('Enter');
            await insertCard(page, {cardName: 'divider'});
            await page.keyboard.type('Second paragraph');
            await page.keyboard.press(`${ctrlOrCmd(page)}+A`);

            const buttonSelector = `[data-kg-floating-toolbar] [data-kg-toolbar-button="h2"] button`;
            await page.click(buttonSelector);

            await assertHTML(page, html`
                <h2 dir="ltr"><span data-lexical-text="true">First paragraph</span></h2>
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="false" data-kg-card="horizontalrule">
                    </div>
                </div>
                <h2 dir="ltr"><span data-lexical-text="true">Second paragraph</span></h2>
            `, {ignoreCardContents: true});
        });

        test('toggles all text when text+image cards are selected', async function () {
            const filePath = path.relative(process.cwd(), __dirname + '/fixtures/large-image.png');

            await focusEditor(page);
            await page.keyboard.type('First paragraph');
            await page.keyboard.press('Enter');

            const [fileChooser] = await Promise.all([
                page.waitForEvent('filechooser'),
                await insertCard(page, {cardName: 'image'})
            ]);
            await fileChooser.setFiles([filePath]);

            await expect(page.getByTestId('image-card-populated')).toBeVisible();

            await page.keyboard.press('ArrowDown');
            await page.keyboard.type('Second paragraph');
            await page.keyboard.press(`${ctrlOrCmd(page)}+A`);

            const buttonSelector = `[data-kg-floating-toolbar] [data-kg-toolbar-button="h2"] button`;
            await page.click(buttonSelector);

            await assertHTML(page, html`
                <h2 dir="ltr"><span data-lexical-text="true">First paragraph</span></h2>
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="false" data-kg-card="image">
                    </div>
                </div>
                <h2 dir="ltr"><span data-lexical-text="true">Second paragraph</span></h2>
            `, {ignoreCardContents: true});
        });

        test('toggles all text when text+audio cards are selected', async function () {
            const filePath = path.relative(process.cwd(), __dirname + '/fixtures/large-image.png');

            await focusEditor(page);
            await page.keyboard.type('First paragraph');
            await page.keyboard.press('Enter');

            const [fileChooser] = await Promise.all([
                page.waitForEvent('filechooser'),
                await insertCard(page, {cardName: 'audio'})
            ]);
            await fileChooser.setFiles([filePath]);

            await page.keyboard.press('ArrowDown');
            await page.keyboard.type('Second paragraph');
            await page.keyboard.press(`${ctrlOrCmd(page)}+A`);

            const buttonSelector = `[data-kg-floating-toolbar] [data-kg-toolbar-button="h2"] button`;
            await page.click(buttonSelector);

            await assertHTML(page, html`
                <h2 dir="ltr"><span data-lexical-text="true">First paragraph</span></h2>
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="false" data-kg-card="audio">
                    </div>
                </div>
                <h2 dir="ltr"><span data-lexical-text="true">Second paragraph</span></h2>
            `, {ignoreCardContents: true});
        });
    });
});
