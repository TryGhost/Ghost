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

        async function selectWordWithMouse(word) {
            const rect = await getTextRect(word);
            const y = (rect.top + rect.bottom) / 2;
            await page.mouse.move(rect.left + 1, y);
            await page.mouse.down();
            await page.mouse.move(rect.right - 1, y, {steps: 5});
            await page.mouse.up();
            await expect(page.locator('[data-kg-floating-toolbar]')).toHaveCSS('opacity', '1');
        }

        async function scrollFirstLineTo(viewportTop) {
            await page.evaluate((targetTop) => {
                const scroller = document.querySelector('.h-full.overflow-auto');
                const line = document.querySelector('.koenig-lexical [data-lexical-text]');
                scroller.scrollTop += line.getBoundingClientRect().top - targetTop;
            }, viewportTop);
        }

        async function getToolbarAndSelectionRects() {
            return page.evaluate(() => {
                const toolbar = document.querySelector('[data-kg-floating-toolbar]').getBoundingClientRect();
                const selection = window.getSelection().getRangeAt(0).getBoundingClientRect();
                return {toolbar: {top: toolbar.top, bottom: toolbar.bottom}, selection: {top: selection.top, bottom: selection.bottom}};
            });
        }

        async function typeTextThenScroll() {
            await focusEditor(page);
            await page.keyboard.type(TEXT);
            for (let i = 0; i < 40; i++) {
                await page.keyboard.press('Enter');
                await page.keyboard.type(`filler ${i}`);
            }
        }

        test('shows below a selection at the top of the screen', async function () {
            await typeTextThenScroll();
            await scrollFirstLineTo(4);

            await selectWordWithMouse('three');

            const {toolbar, selection} = await getToolbarAndSelectionRects();
            expect(toolbar.top).toBeGreaterThanOrEqual(0);
            expect(toolbar.top).toBeGreaterThanOrEqual(selection.bottom);
        });

        test('shows below the last line of a multi-line selection at the top of the screen', async function () {
            await typeTextThenScroll();
            await scrollFirstLineTo(4);

            const start = await getTextRect('three');
            const end = await page.evaluate(() => {
                const line = document.querySelectorAll('.koenig-lexical [data-lexical-text]')[1];
                const {left, right, top, bottom} = line.getBoundingClientRect();
                return {left, right, top, bottom};
            });
            await page.mouse.move(start.left + 1, (start.top + start.bottom) / 2);
            await page.mouse.down();
            await page.mouse.move(end.right - 1, (end.top + end.bottom) / 2, {steps: 5});
            await page.mouse.up();
            await expect(page.locator('[data-kg-floating-toolbar]')).toHaveCSS('opacity', '1');

            const {toolbar, selection} = await getToolbarAndSelectionRects();
            expect(toolbar.top).toBeGreaterThanOrEqual(selection.bottom);
        });

        test('stays clear of a header declared with scroll-padding-top', async function () {
            const HEADER = 120;
            await typeTextThenScroll();
            await page.evaluate((header) => {
                document.querySelector('.h-full.overflow-auto').style.scrollPaddingTop = `${header}px`;
            }, HEADER);

            try {
                // the line is visible just below the header, with no room for the toolbar above it
                await scrollFirstLineTo(HEADER + 4);
                await selectWordWithMouse('three');

                const {toolbar, selection} = await getToolbarAndSelectionRects();
                expect(toolbar.top).toBeGreaterThanOrEqual(HEADER);
                expect(toolbar.top).toBeGreaterThanOrEqual(selection.bottom);
            } finally {
                await page.evaluate(() => {
                    document.querySelector('.h-full.overflow-auto').style.scrollPaddingTop = '';
                });
            }
        });

        test('stays on screen when the selection scrolls out of view', async function () {
            await typeTextThenScroll();
            await scrollFirstLineTo(300);
            await selectWordWithMouse('three');
            const before = (await getToolbarAndSelectionRects()).toolbar.top;

            await scrollFirstLineTo(-200);

            // the selection is now above the screen; the toolbar must have followed the
            // scroll and stopped at the top edge of the visible area (top 0 in this fixture)
            await expect.poll(async () => {
                const {toolbar, selection} = await getToolbarAndSelectionRects();
                return selection.bottom < 0 && Math.abs(toolbar.top) < 1;
            }).toBe(true);
            expect(before).toBeGreaterThan(1);
        });

        async function selectLinesWithMouse(firstLine, lastLine) {
            const {start, end} = await page.evaluate(([first, last]) => {
                const lines = Array.from(document.querySelectorAll('.koenig-lexical [data-lexical-text]'));
                const rect = el => el.getBoundingClientRect();
                const a = lines[first];
                const b = lines[last];
                return {
                    start: {x: rect(a).left + 1, y: (rect(a).top + rect(a).bottom) / 2},
                    end: {x: rect(b).right - 1, y: (rect(b).top + rect(b).bottom) / 2}
                };
            }, [firstLine, lastLine]);
            await page.mouse.move(start.x, start.y);
            await page.mouse.down();
            await page.mouse.move(end.x, end.y, {steps: 5});
            await page.mouse.up();
            await expect(page.locator('[data-kg-floating-toolbar]')).toHaveCSS('opacity', '1');
        }

        // opens link search with its default suggestions loaded, so the panel is at full size
        async function openLinkSearch() {
            await page.click('[data-kg-floating-toolbar] [data-kg-toolbar-button="link"] button');
            await expect(page.getByTestId('link-input')).toBeVisible();
            await expect(page.getByTestId('link-input-listOption').first()).toBeVisible();
        }

        async function expectLinkSearchOnScreenClearOfFormatToolbar(visibleBottom = 1000) {
            await expect.poll(async () => {
                const {format, link} = await page.evaluate(() => {
                    const formatRect = document.querySelector('[data-kg-floating-toolbar]').getBoundingClientRect();
                    const linkRect = document.querySelector('[data-testid="link-input"]').closest('.fixed').getBoundingClientRect();
                    return {
                        format: {top: formatRect.top, bottom: formatRect.bottom},
                        link: {top: linkRect.top, bottom: linkRect.bottom}
                    };
                });
                return {
                    onScreen: link.top >= 0 && link.bottom <= visibleBottom + 0.5,
                    clearOfFormatToolbar: link.top >= format.bottom || link.bottom <= format.top
                };
            }).toEqual({onScreen: true, clearOfFormatToolbar: true});
        }

        // a short scroll container stands in for the area left above an on-screen keyboard
        async function withEditorHeight(height, run) {
            await page.evaluate((h) => {
                document.querySelector('.h-full.overflow-auto').style.height = `${h}px`;
            }, height);
            try {
                await run();
            } finally {
                await page.evaluate(() => {
                    document.querySelector('.h-full.overflow-auto').style.height = '';
                });
            }
        }

        test('keeps the link search below the format toolbar when it fits in a short visible area', async function () {
            await typeTextThenScroll();
            await withEditorHeight(400, async () => {
                await scrollFirstLineTo(4);
                await selectWordWithMouse('three');
                await openLinkSearch();

                await expectLinkSearchOnScreenClearOfFormatToolbar(400);
                const {formatBottom, linkTop} = await page.evaluate(() => ({
                    formatBottom: document.querySelector('[data-kg-floating-toolbar]').getBoundingClientRect().bottom,
                    linkTop: document.querySelector('[data-testid="link-input"]').closest('.fixed').getBoundingClientRect().top
                }));
                expect(linkTop).toBeGreaterThanOrEqual(formatBottom);
            });
        });

        test('shortens the link search results when neither side of the format toolbar has room', async function () {
            await typeTextThenScroll();
            await withEditorHeight(220, async () => {
                await scrollFirstLineTo(4);
                await selectWordWithMouse('three');
                await openLinkSearch();

                await expectLinkSearchOnScreenClearOfFormatToolbar(220);
            });
        });

        test('lets shortened link search results grow back once the format toolbar is above the selection', async function () {
            await typeTextThenScroll();
            await withEditorHeight(220, async () => {
                await scrollFirstLineTo(4);
                await selectWordWithMouse('three');
                await openLinkSearch();
                await expect.poll(() => page.evaluate(() => {
                    return document.querySelector('[data-testid="link-input"]').closest('.fixed').querySelector('ul').style.maxHeight;
                })).not.toBe('');
            });

            // full height again, and room above the selection for the format toolbar
            await scrollFirstLineTo(300);

            // the DOM selection is in the link input now, so measure the selected word itself
            await expect.poll(async () => {
                const selection = await getTextRect('three');
                const {format, maxHeight} = await page.evaluate(() => ({
                    format: document.querySelector('[data-kg-floating-toolbar]').getBoundingClientRect().top,
                    maxHeight: document.querySelector('[data-testid="link-input"]').closest('.fixed').querySelector('ul').style.maxHeight
                }));
                return {formatAbove: format < selection.top, maxHeight};
            }).toEqual({formatAbove: true, maxHeight: ''});
        });

        test('keeps the link search on screen when the format toolbar is pinned to the bottom', async function () {
            await typeTextThenScroll();
            await scrollFirstLineTo(4);

            // from the top of the screen to its bottom edge, so the format toolbar has to be
            // clamped to the bottom of the visible area
            const lastLine = await page.evaluate(() => {
                const lines = Array.from(document.querySelectorAll('.koenig-lexical [data-lexical-text]'));
                return lines.findIndex(line => line.getBoundingClientRect().bottom > window.innerHeight * 0.95) - 1;
            });
            await selectLinesWithMouse(0, lastLine);
            await openLinkSearch();

            await expectLinkSearchOnScreenClearOfFormatToolbar();
        });

        test('keeps the link search on screen for a flipped selection near the end of the document', async function () {
            await typeTextThenScroll();

            // scroll to the end, then put a line at the top of the screen and select from it
            // down to the middle, where results below would run past the end of the document
            const {first, last} = await page.evaluate(() => {
                const scroller = document.querySelector('.h-full.overflow-auto');
                scroller.scrollTop = scroller.scrollHeight;
                const lines = Array.from(document.querySelectorAll('.koenig-lexical [data-lexical-text]'));
                const firstIndex = lines.findIndex(line => line.getBoundingClientRect().bottom > 0);
                scroller.scrollTop -= 4 - lines[firstIndex].getBoundingClientRect().top;
                const lastIndex = lines.findIndex(line => line.getBoundingClientRect().bottom > window.innerHeight * 0.7);
                return {first: firstIndex, last: lastIndex};
            });
            await selectLinesWithMouse(first, last);
            await openLinkSearch();

            await expectLinkSearchOnScreenClearOfFormatToolbar();
        });

        test('keeps the link search below a format toolbar that flipped below the selection', async function () {
            await typeTextThenScroll();
            await scrollFirstLineTo(4);
            await selectWordWithMouse('three');
            await openLinkSearch();

            await expectLinkSearchOnScreenClearOfFormatToolbar();
            const {formatBottom, linkTop} = await page.evaluate(() => ({
                formatBottom: document.querySelector('[data-kg-floating-toolbar]').getBoundingClientRect().bottom,
                linkTop: document.querySelector('[data-testid="link-input"]').closest('.fixed').getBoundingClientRect().top
            }));
            expect(linkTop).toBeGreaterThanOrEqual(formatBottom);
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
