import {FIREFOX_FAILURES, assertHTML, assertSelection, ctrlOrCmd, fixmeInFirefox, focusEditor, getScrollPosition, html, initialize, insertCard, isMac, pasteText} from '../utils/e2e';
import {expect, test} from '@playwright/test';

test.describe('Card behaviour', async () => {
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

    test.describe('CLICKS', function () {
        test('click selects card', async function () {
            await focusEditor(page);
            await page.keyboard.type('---');
            await page.keyboard.type('---');

            // clicking first HR card makes it selected
            await page.click('hr');
            await assertHTML(page, html`
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="true" data-kg-card="horizontalrule">
                        <hr>
                    </div>
                </div>
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="false" data-kg-card="horizontalrule">
                        <hr>
                    </div>
                </div>
                <p><br></p>
            `);

            // clicking second HR card deselects the first and selects the second
            await page.click('[data-lexical-decorator]:nth-of-type(2) hr');
            await assertHTML(page, html`
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="false" data-kg-card="horizontalrule">
                        <hr>
                    </div>
                </div>
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="true" data-kg-card="horizontalrule">
                        <hr>
                    </div>
                </div>
                <p><br></p>
            `);
        });

        test('click keeps selection', async function () {
            await focusEditor(page);
            await page.keyboard.type('---');
            await page.click('hr');
            await page.click('hr');

            await assertHTML(page, html`
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="true" data-kg-card="horizontalrule">
                        <hr>
                    </div>
                </div>
                <p><br></p>
            `);
        });

        test('click off deselects', async function () {
            await focusEditor(page);
            await page.keyboard.type('---');
            await page.click('hr');
            await page.click('p');

            await assertHTML(page, html`
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="false" data-kg-card="horizontalrule">
                        <hr>
                    </div>
                </div>
                <p><br></p>
            `);
        });

        test('click outside editor deselects', async function () {
            await focusEditor(page);
            await page.keyboard.type('---');
            await page.click('hr');
            await page.click('body');

            await assertHTML(page, html`
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="false" data-kg-card="horizontalrule">
                        <hr>
                    </div>
                </div>
                <p><br></p>
            `);
        });

        test('double-click on an unselected card puts it into edit mode', async function () {
            await focusEditor(page);
            // TODO: Update this after setting to isEditing on creation
            await page.keyboard.type('```javascript ');

            await page.click('div[data-kg-card="codeblock"]');
            await page.click('div[data-kg-card="codeblock"]');

            expect(await page.locator('[data-kg-card-editing="true"]')).not.toBeNull();
        });

        test('single clicking on a selected card puts it into edit mode', async function () {
            await focusEditor(page);
            // TODO: Update this after setting to isEditing on creation
            await page.keyboard.type('```javascript ');
            // Click to select
            await page.click('div[data-kg-card="codeblock"]');
            // Click to edit
            await page.click('div[data-kg-card="codeblock"]');

            expect(await page.locator('[data-kg-card-editing="true"]')).not.toBeNull();
        });

        test('clicking outside the edit mode card switches back to display mode', async function () {
            await focusEditor(page);
            await page.keyboard.press('Enter');
            await page.keyboard.press('Enter');
            await page.keyboard.press('Enter');
            await page.keyboard.press('Enter');
            await page.keyboard.type('```javascript ');

            await page.click('div[data-kg-card="codeblock"]');
            await page.click('div[data-kg-card="codeblock"]');

            expect(await page.locator('[data-kg-card-editing="true"]')).not.toBeNull();

            await page.click('p');
            expect(await page.locator('[data-kg-card-editing="false"]'));
        });

        test('clicking outside the editor and then on a card focuses the editor', async function () {
            fixmeInFirefox(FIREFOX_FAILURES.codeCardShortcut);
            await focusEditor(page);
            await page.keyboard.type('```javascript ');
            await page.keyboard.type('import React from "react"');

            const title = page.getByTestId('post-title');
            await title.click();
            let titleHasFocus = await title.evaluate(node => document.activeElement === node);
            expect(titleHasFocus).toEqual(true);

            await page.click('div[data-kg-card="codeblock"]');
            const editor = await page.locator('div.kg-prose').first();
            let editorHasFocus = await editor.evaluate(node => document.activeElement === node);
            expect(editorHasFocus).toEqual(true);
        });

        test('clicking outside the empty edit mode card removes the card', async function () {
            await focusEditor(page);
            await page.keyboard.type('```javascript ');

            expect(await page.locator('[data-kg-card-editing="true"]')).not.toBeNull();

            await page.click('.koenig-lexical');
            await assertHTML(page, html`
                <p><br /></p>
            `);
        });

        test('clicking on another card when a card is in edit mode selected new card and switches old card to display mode', async function () {
            fixmeInFirefox(FIREFOX_FAILURES.codeCardShortcut);
            await focusEditor(page);
            await page.keyboard.type('```python ');
            await page.waitForSelector('[data-kg-card="codeblock"] [contenteditable="true"]');
            await page.keyboard.type('import pandas as pd');
            await page.keyboard.press('Meta+Enter');
            await page.waitForSelector('[data-kg-card="codeblock"][data-kg-card-selected="true"][data-kg-card-editing="false"]');
            await page.keyboard.press('Enter');
            await page.keyboard.type('```javascript ');
            await page.waitForSelector('[data-kg-card="codeblock"] [contenteditable="true"]');
            await page.keyboard.type('import React from "react"');
            await page.keyboard.press('Meta+Enter');
            await page.waitForSelector('[data-kg-card="codeblock"][data-kg-card-selected="true"][data-kg-card-editing="false"]');

            // Neither card should be in editing mode right now
            await assertHTML(page, html`
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="false" data-kg-card="codeblock">
                    </div>
                </div>
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="true" data-kg-card="codeblock">
                    </div>
                </div>
            `, {ignoreCardContents: true, ignoreCardToolbarContents: true});

            // Select the python card
            await page.click('div[data-kg-card="codeblock"]');
            // Click the selected card again to enter editing mode
            await page.click('div[data-kg-card-selected="true"]');

            // Now the first card should be editing and the second card should not be
            await expect(await page.locator('[data-kg-card-editing="true"]')).not.toBeNull();
            await expect(await page.locator('[data-kg-card-editing="false"]')).not.toBeNull();

            // Click the card that's not currently editing (second card)
            await page.click('div[data-kg-card-editing="false"]');
            // Now neither card should be editing
            await expect(await page.locator('[data-kg-card-editing="true"]')).toHaveCount(0);

            await assertHTML(page, html`
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="false" data-kg-card="codeblock">
                        <div>
                            <pre><code class="language-python">import pandas as pd</code></pre>
                            <div><span>python</span></div>
                        </div>
                    </div>
                </div>
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="true" data-kg-card="codeblock">
                        <div>
                            <pre><code class="language-javascript">import React from "react"</code></pre>
                            <div><span>javascript</span></div>
                        </div>
                    <figcaption></figcaption>
                    <div data-kg-card-toolbar="button"></div>
                    </div>
                </div>

            `, {ignoreCardToolbarContents: true, ignoreCardCaptionContents: true});
        });

        test('clicking below the editor focuses the editor if last node is a paragraph', async function () {
            await focusEditor(page);
            await page.keyboard.type('Here is some text');

            await page.mouse.click(100, 900);
            await assertSelection(page, {
                anchorOffset: 1,
                anchorPath: [0],
                focusOffset: 1,
                focusPath: [0]
            });
        });

        test('clicking below the editor focuses the editor if last node is a card', async function () {
            fixmeInFirefox(FIREFOX_FAILURES.codeCardShortcut);
            await focusEditor(page);
            await page.keyboard.type('```javascript ');
            await page.waitForSelector('[data-kg-card="codeblock"] .cm-editor');
            await page.keyboard.type('import React from "react"');
            await page.keyboard.press('Meta+Enter');
            await page.waitForSelector('[data-kg-card="codeblock"][data-kg-card-selected="true"][data-kg-card-editing="false"]');

            await page.mouse.click(100, 900);

            await assertHTML(page, html`
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="false" data-kg-card="codeblock">
                    </div>
                </div>
                <p><br /></p>
            `, {ignoreCardContents: true});

            await assertSelection(page, {
                anchorOffset: 0,
                anchorPath: [1],
                focusOffset: 0,
                focusPath: [1]
            });
        });

        //test.fixme('lazy click puts card in edit mode');
        test('clicking in the space between cards selects the card under it', async function () {
            fixmeInFirefox(FIREFOX_FAILURES.codeCardShortcut);
            await focusEditor(page);
            await page.keyboard.type('---');
            await page.keyboard.type('```javascript ');
            await page.waitForSelector('[data-kg-card="codeblock"] .cm-editor');
            await page.keyboard.type('import React from "react"');
            await page.keyboard.press('Meta+Enter');
            await page.keyboard.press('ArrowUp');

            await assertHTML(page, html`
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="true" data-kg-card="horizontalrule">
                        <hr>
                    </div>
                </div>
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="false" data-kg-card="codeblock">
                    </div>
                </div>
            `, {ignoreCardContents: true});

            await page.mouse.click(275, 275);

            await assertHTML(page, html`
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="false" data-kg-card="horizontalrule">
                        <hr>
                    </div>
                </div>
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="true" data-kg-card="codeblock">
                    </div>
                </div>
            `, {ignoreCardContents: true});
        });

        // Lexical waits for the selectionchange of a press on text, and a press that leaves
        // the cursor where it was fires none. Chromium places a caret at the start of the
        // editor while a card is selected, when the mouse is released or a key is pressed,
        // which must not be taken for the one the earlier press was waiting for
        test.describe('after a click that did not move the cursor', function () {
            let lastParagraph;

            const card = () => page.locator('[data-kg-card="horizontalrule"]');

            async function selectionChangesSettled() {
                await page.evaluate(() => new Promise((resolve) => {
                    requestAnimationFrame(() => requestAnimationFrame(resolve));
                }));
            }

            async function placeCursor() {
                await lastParagraph.click();
                await selectionChangesSettled();
            }

            async function clickWithoutMovingCursor() {
                await page.evaluate(() => {
                    window.selectionChanges = 0;
                    window.countSelectionChange = () => {
                        window.selectionChanges += 1;
                    };
                    document.addEventListener('selectionchange', window.countSelectionChange);
                });

                await lastParagraph.click();
                await selectionChangesSettled();

                const selectionChanges = await page.evaluate(() => {
                    document.removeEventListener('selectionchange', window.countSelectionChange);
                    return window.selectionChanges;
                });
                expect(selectionChanges).toEqual(0);
            }

            // Chromium's caret comes at its own time after a key selects the card
            async function placeCaretAtStartOfEditor() {
                await expect(card()).toHaveAttribute('data-kg-card-selected', 'true');
                await page.evaluate(() => {
                    const firstText = document.querySelector('[data-lexical-editor] > p span').firstChild;
                    window.getSelection().collapse(firstText, 0);
                });
                await selectionChangesSettled();
            }

            async function expectDeleteToRemoveCard() {
                await expect(card()).toHaveAttribute('data-kg-card-selected', 'true');

                await page.keyboard.press('Delete');

                await expect(card()).toHaveCount(0);
                await expect(page.locator('[data-lexical-editor] > p').first()).toHaveText('First paragraph');
                await expect(lastParagraph).toHaveText('Last paragraph');
            }

            test.beforeEach(async function () {
                await focusEditor(page);
                await page.keyboard.type('First paragraph');
                await page.keyboard.press('Enter');
                await page.keyboard.type('---');
                await page.keyboard.type('Last paragraph');
                lastParagraph = page.locator('[data-lexical-editor] > p').last();
            });

            test('click selects card', async function () {
                await placeCursor();
                await clickWithoutMovingCursor();

                // the caret comes with the release: a click without a delay does not show the bug
                await page.click('hr', {delay: 100});

                await expectDeleteToRemoveCard();
            });

            test('up selects card', async function () {
                await placeCursor();
                await clickWithoutMovingCursor();

                await page.keyboard.press('ArrowUp');
                await placeCaretAtStartOfEditor();

                await expectDeleteToRemoveCard();
            });

            test('up selects card when the press was cancelled', async function () {
                await placeCursor();
                // a press whose release never comes, as when the browser takes it over for a drag
                await lastParagraph.evaluate((element) => {
                    const press = {bubbles: true, pointerId: 7, pointerType: 'pen'};
                    element.dispatchEvent(new PointerEvent('pointerdown', press));
                    element.dispatchEvent(new PointerEvent('pointercancel', press));
                });

                await page.keyboard.press('ArrowUp');
                await placeCaretAtStartOfEditor();

                await expectDeleteToRemoveCard();
            });

            test('typing keeps a format set at the cursor', async function () {
                await placeCursor();
                await page.keyboard.press(`${ctrlOrCmd(page)}+B`);
                // Lexical keeps a format through selection changes for 200ms by itself
                await page.waitForTimeout(250);
                await clickWithoutMovingCursor();

                await page.keyboard.type('bold');

                await expect(lastParagraph.locator('strong')).toHaveText('bold');
            });
        });

        // a quick click is released before its selectionchange comes
        test('quick click from a selected card into formatted text keeps the format', async function () {
            await focusEditor(page);
            await page.keyboard.type('---');
            await page.keyboard.press(`${ctrlOrCmd(page)}+B`);
            await page.keyboard.type('bold');
            await page.click('hr');
            await expect(page.locator('[data-kg-card="horizontalrule"]')).toHaveAttribute('data-kg-card-selected', 'true');

            await page.click('[data-lexical-editor] strong');
            await page.keyboard.type('er');

            await expect(page.locator('[data-lexical-editor] strong')).toHaveText('boerld');
        });
    });

    test.describe('LEFT', function () {
        // deselects card and moves cursor onto paragraph
        test('with selected card after paragraph', async function () {
            await focusEditor(page);
            await page.keyboard.press('Enter');
            await page.keyboard.type('---');
            await page.click('hr');

            await assertHTML(page, html`
                <p><br></p>
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="true" data-kg-card="horizontalrule">
                        <hr>
                    </div>
                </div>
                <p><br></p>
            `);

            await page.keyboard.press('ArrowLeft');

            await assertHTML(page, html`
                <p><br></p>
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="false" data-kg-card="horizontalrule">
                        <hr>
                    </div>
                </div>
                <p><br></p>
            `);

            await assertSelection(page, {
                anchorOffset: 0,
                anchorPath: [0],
                focusOffset: 0,
                focusPath: [0]
            });
        });

        // moves selection to previous card
        test('when selected card is after card', async function () {
            await focusEditor(page);
            await page.keyboard.type('---');
            await page.keyboard.type('---');

            await page.keyboard.press('ArrowLeft');

            await assertHTML(page, html`
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="false" data-kg-card="horizontalrule">
                        <hr>
                    </div>
                </div>
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="true" data-kg-card="horizontalrule">
                        <hr>
                    </div>
                </div>
                <p><br></p>
            `);

            await page.keyboard.press('ArrowLeft');

            await assertHTML(page, html`
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="true" data-kg-card="horizontalrule">
                        <hr>
                    </div>
                </div>
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="false" data-kg-card="horizontalrule">
                        <hr>
                    </div>
                </div>
                <p><br></p>
            `);
        });

        // triggers "caret left at top" prop fn
        //test.fixme('when selected card is first section');
    });

    test.describe('RIGHT', function () {
        test('with selected card before paragraph', async function () {
            await focusEditor(page);
            await page.keyboard.type('---');
            await page.click('hr');

            await assertHTML(page, html`
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="true" data-kg-card="horizontalrule">
                        <hr>
                    </div>
                </div>
                <p><br></p>
            `);

            await page.keyboard.press('ArrowRight');

            await assertHTML(page, html`
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="false" data-kg-card="horizontalrule">
                        <hr>
                    </div>
                </div>
                <p><br></p>
            `);

            await assertSelection(page, {
                anchorOffset: 0,
                anchorPath: [1],
                focusOffset: 0,
                focusPath: [1]
            });
        });

        // moves selection to previous card
        test('when selected card is before card', async function () {
            await focusEditor(page);
            await page.keyboard.type('---');
            await page.keyboard.type('---');
            await page.click('hr');

            await assertHTML(page, html`
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="true" data-kg-card="horizontalrule">
                        <hr>
                    </div>
                </div>
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="false" data-kg-card="horizontalrule">
                        <hr>
                    </div>
                </div>
                <p><br></p>
            `);

            await page.keyboard.press('ArrowRight');

            await assertHTML(page, html`
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="false" data-kg-card="horizontalrule">
                        <hr>
                    </div>
                </div>
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="true" data-kg-card="horizontalrule">
                        <hr>
                    </div>
                </div>
                <p><br></p>
            `);

            await page.keyboard.press('ArrowRight');

            await assertHTML(page, html`
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="false" data-kg-card="horizontalrule">
                        <hr>
                    </div>
                </div>
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="false" data-kg-card="horizontalrule">
                        <hr>
                    </div>
                </div>
                <p><br></p>
            `);

            await assertSelection(page, {
                anchorOffset: 0,
                anchorPath: [2],
                focusOffset: 0,
                focusPath: [2]
            });
        });
    });

    test.describe('UP', function () {
        // moves caret to end of paragraph
        test('with selected card after paragraph', async function () {
            await focusEditor(page);
            await page.keyboard.type('First line');
            await page.keyboard.down('Shift');
            await page.keyboard.press('Enter');
            await page.keyboard.up('Shift');
            await page.keyboard.type('Second line');
            await page.keyboard.press('Enter');
            await insertCard(page, {cardName: 'divider'});

            // sanity check
            await assertHTML(page, html`
                <p>
                    <span data-lexical-text="true">First line</span>
                    <br />
                    <span data-lexical-text="true">Second line</span>
                </p>
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="false" data-kg-card="horizontalrule"><hr /></div>
                </div>
                <p><br /></p>
            `);

            await page.click('[data-kg-card="horizontalrule"]');
            await expect(await page.locator('[data-kg-card-selected="true"]')).not.toBeNull();

            await page.keyboard.press('ArrowUp');

            // caret is at end of second line of paragraph
            await assertSelection(page, {
                anchorOffset: 11,
                anchorPath: [0, 2, 0],
                focusOffset: 11,
                focusPath: [0, 2, 0]
            });

            // card is no longer selected
            await expect(await page.locator('[data-kg-card-selected="true"]')).toHaveCount(0);
        });

        // selects the previous card
        test('with selected card after card', async function () {
            await focusEditor(page);
            await page.keyboard.type('---');
            await page.keyboard.type('---');
            await page.click('[data-lexical-decorator]:nth-of-type(2)');

            // sanity check, second card is selected
            await assertHTML(page, html`
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="false" data-kg-card="horizontalrule"><hr /></div>
                </div>
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="true" data-kg-card="horizontalrule"><hr /></div>
                </div>
                <p><br /></p>
            `);

            await page.keyboard.press('ArrowUp');

            // first card is now selected
            await assertHTML(page, html`
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="true" data-kg-card="horizontalrule"><hr /></div>
                </div>
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="false" data-kg-card="horizontalrule"><hr /></div>
                </div>
                <p><br /></p>
            `);
        });

        // selects the card once caret reaches top of paragraph
        test('moving through paragraph to card', async function () {
            fixmeInFirefox(FIREFOX_FAILURES.arrowsLeaveCardEditor);
            await focusEditor(page);
            await page.keyboard.type('---');
            await expect(await page.locator('[data-kg-card="horizontalrule"]')).toBeVisible();
            // three lines of text - paste it because keyboard.type is slow for long text
            const text = 'Chislic bacon flank andouille picanha turkey porchetta chuck venison shank. Beef sirloin bresaola, meatball hamburger pork belly shankle. Frankfurter brisket t-bone alcatra porchetta tongue flank pork chop kevin picanha prosciutto meatball.';
            await pasteText(page, text);

            await expect(await page.getByText(text)).toBeVisible();

            // place cursor at beginning of third line
            const textLocator = await page.locator('[data-lexical-editor] > p');
            const pRect = await textLocator.boundingBox();
            await page.mouse.click(pRect.x + 1, pRect.y + pRect.height - 5);

            await assertSelection(page, {
                anchorOffset: 220,
                anchorPath: [1, 0, 0],
                focusOffset: 220,
                focusPath: [1, 0, 0]
            });

            await page.keyboard.press('ArrowUp');

            await assertSelection(page, {
                anchorOffset: 150,
                anchorPath: [1, 0, 0],
                focusOffset: 150,
                focusPath: [1, 0, 0]
            });

            await page.keyboard.press('ArrowUp');

            await assertSelection(page, {
                anchorOffset: 76,
                anchorPath: [1, 0, 0],
                focusOffset: 76,
                focusPath: [1, 0, 0]
            });

            await page.keyboard.press('ArrowUp');

            await expect(await page.locator('[data-kg-card-selected="true"]')).toHaveCount(0);
            await assertSelection(page, {
                anchorOffset: 0,
                anchorPath: [1, 0, 0],
                focusOffset: 0,
                focusPath: [1, 0, 0]
            });

            await page.keyboard.press('ArrowUp');

            // card is selected
            await assertHTML(page, html`
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="true" data-kg-card="horizontalrule"><hr /></div>
                </div>
                <p>
                    <span data-lexical-text="true">
                        Chislic bacon flank andouille picanha turkey porchetta chuck venison shank. Beef
                        sirloin bresaola, meatball hamburger pork belly shankle. Frankfurter brisket t-bone
                        alcatra porchetta tongue flank pork chop kevin picanha prosciutto meatball.
                    </span>
                </p>
            `);
        });

        test('moving through paragraph with breaks to card', async function () {
            await focusEditor(page);
            await page.keyboard.type('---');
            await page.keyboard.type('First line');
            await page.keyboard.down('Shift');
            await page.keyboard.press('Enter');
            await page.keyboard.press('Enter');
            await page.keyboard.up('Shift');
            await page.keyboard.type('Second line after break');

            // sanity check, caret is at end of second line after break
            await assertSelection(page, {
                anchorOffset: 23,
                anchorPath: [1, 3, 0],
                focusOffset: 23,
                focusPath: [1, 3, 0]
            });

            await page.keyboard.press('ArrowUp');

            // caret moved to empty line
            await assertSelection(page, {
                anchorOffset: 2,
                anchorPath: [1],
                focusOffset: 2,
                focusPath: [1]
            });

            await page.keyboard.press('ArrowUp');

            // caret moved to end of first line
            await assertSelection(page, {
                anchorOffset: 10,
                anchorPath: [1, 0, 0],
                focusOffset: 10,
                focusPath: [1, 0, 0]
            });

            await page.keyboard.press('ArrowUp');

            // card is selected
            await assertHTML(page, html`
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="true" data-kg-card="horizontalrule"><hr /></div>
                </div>
                <p>
                    <span data-lexical-text="true">First line</span>
                    <br>
                    <br>
                    <span data-lexical-text="true">Second line after break</span>
                </p>
            `);
        });
    });

    test.describe('DOWN', function () {
        // moves caret to beginning of paragraph
        test('with selected card before paragraph', async function () {
            await focusEditor(page);
            await page.keyboard.type('---');
            await page.keyboard.type('First line');
            await page.keyboard.down('Shift');
            await page.keyboard.press('Enter');
            await page.keyboard.up('Shift');
            await page.keyboard.type('Second line');

            await page.click('[data-lexical-decorator]');

            // sanity check
            await assertHTML(page, html`
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="true" data-kg-card="horizontalrule"><hr /></div>
                </div>
                <p>
                    <span data-lexical-text="true">First line</span>
                    <br />
                    <span data-lexical-text="true">Second line</span>
                </p>
            `);

            await page.keyboard.press('ArrowDown');

            // caret is at beginning of paragraph
            await assertSelection(page, {
                anchorOffset: 0,
                anchorPath: [1, 0, 0],
                focusOffset: 0,
                focusPath: [1, 0, 0]
            });

            // card is no longer selected
            await expect(await page.locator('[data-kg-card-selected="true"]')).toHaveCount(0);
        });

        // selects the next card
        test('with selected card before card', async function () {
            await focusEditor(page);
            await page.keyboard.type('---');
            await page.keyboard.type('---');
            await page.click('[data-lexical-decorator]');

            // sanity check, first card is selected
            await assertHTML(page, html`
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="true" data-kg-card="horizontalrule"><hr /></div>
                </div>
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="false" data-kg-card="horizontalrule"><hr /></div>
                </div>
                <p><br /></p>
            `);

            await page.keyboard.press('ArrowDown');

            // first card is now selected
            await assertHTML(page, html`
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="false" data-kg-card="horizontalrule"><hr /></div>
                </div>
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="true" data-kg-card="horizontalrule"><hr /></div>
                </div>
                <p><br /></p>
            `);
        });

        // selects the card once caret reaches bottom of paragraph
        test('moving through paragraph to card', async function () {
            await focusEditor(page);
            await page.keyboard.type('First line');
            await page.keyboard.down('Shift');
            await page.keyboard.press('Enter');
            await page.keyboard.press('Enter');
            await page.keyboard.up('Shift');
            await page.keyboard.type('Second line after break');
            await page.keyboard.press('Enter');
            await page.keyboard.type('---');

            // place cursor at beginning of first line
            const pHandle = await page.locator('[data-lexical-editor] > p').nth(0);
            const pRect = await pHandle.boundingBox();
            await page.mouse.click(pRect.x + 5, pRect.y + 5);

            // sanity check
            await assertSelection(page, {
                anchorOffset: 0,
                anchorPath: [0, 0, 0],
                focusOffset: 0,
                focusPath: [0, 0, 0]
            });

            await page.keyboard.press('ArrowDown');

            // caret on blank break line
            await assertSelection(page, {
                anchorOffset: 2,
                anchorPath: [0],
                focusOffset: 2,
                focusPath: [0]
            });

            await page.keyboard.press('ArrowDown');

            // caret on second line after break
            await assertSelection(page, {
                anchorOffset: 0,
                anchorPath: [0, 3, 0],
                focusOffset: 0,
                focusPath: [0, 3, 0]
            });

            // wait for cursor position to be painted so getClientRects() is accurate
            // when the ArrowDown handler checks if cursor is at bottom of element
            await page.waitForTimeout(50);
            await page.keyboard.press('ArrowDown');

            // card is selected
            await expect(page.locator('[data-kg-card="horizontalrule"][data-kg-card-selected="true"]')).toBeVisible();
        });

        test('keeps the caret\'s column moving through a paragraph before a card', async function () {
            await focusEditor(page);
            await page.keyboard.type('First line');
            await page.keyboard.down('Shift');
            await page.keyboard.press('Enter');
            await page.keyboard.press('Enter');
            await page.keyboard.up('Shift');
            await page.keyboard.type('Second line after break');
            await page.keyboard.press('Enter');
            await page.keyboard.type('---');

            // place the caret at the end of the first line
            const firstLine = await page.locator('[data-lexical-editor] > p span').nth(0).boundingBox();
            await page.mouse.click(firstLine.x + firstLine.width - 1, firstLine.y + firstLine.height / 2);
            await assertSelection(page, {
                anchorOffset: 10,
                anchorPath: [0, 0, 0],
                focusOffset: 10,
                focusPath: [0, 0, 0]
            });

            await page.keyboard.press('ArrowDown');
            await page.keyboard.press('ArrowDown');

            // the caret is below where it started, not at the start of the line
            await assertSelection(page, {
                anchorOffset: [8, 12],
                anchorPath: [0, 3, 0],
                focusOffset: [8, 12],
                focusPath: [0, 3, 0]
            });
        });

        test('with selected card at end of document', async function () {
            await focusEditor(page);
            await page.keyboard.type('---');
            await page.keyboard.press('Backspace');

            // sanity check
            await assertHTML(page, html`
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="true" data-kg-card="horizontalrule">
                        <hr>
                    </div>
                </div>
            `);

            await page.keyboard.press('ArrowDown');

            // should create a new paragraph and move cursor to it
            await assertHTML(page, html`
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="false" data-kg-card="horizontalrule">
                        <hr>
                    </div>
                </div>
                <p><br /></p>
            `);

            await assertSelection(page, {
                anchorPath: [1],
                anchorOffset: 0,
                focusPath: [1],
                focusOffset: 0
            });
        });
    });

    test.describe('ENTER', function () {
        test('with selected card creates paragraph after and moves selection', async function () {
            await focusEditor(page);
            await page.keyboard.type('---');
            await page.click('hr');

            await assertHTML(page, html`
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="true" data-kg-card="horizontalrule">
                        <hr>
                    </div>
                </div>
                <p><br></p>
            `);

            await page.keyboard.press('Enter');

            await assertHTML(page, html`
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="false" data-kg-card="horizontalrule">
                        <hr>
                    </div>
                </div>
                <p><br></p>
                <p><br></p>
            `);

            await assertSelection(page, {
                anchorOffset: 0,
                anchorPath: [1],
                focusOffset: 0,
                focusPath: [1]
            });
        });
    });

    test.describe('BACKSPACE', function () {
        // deletes card and puts cursor at end of previous paragraph
        test('with selected card after paragraph', async function () {
            await focusEditor(page);
            await page.keyboard.type('Testing');
            await page.keyboard.press('Enter');
            await page.keyboard.type('---');
            await page.click('hr');

            await assertHTML(page, html`
                <p><span data-lexical-text="true">Testing</span></p>
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="true" data-kg-card="horizontalrule">
                        <hr>
                    </div>
                </div>
                <p><br></p>
            `);

            await page.keyboard.press('Backspace');

            await assertHTML(page, html`
                <p><span data-lexical-text="true">Testing</span></p>
                <p><br></p>
            `);

            await assertSelection(page, {
                anchorOffset: 7,
                anchorPath: [0, 0, 0],
                focusOffset: 7,
                focusPath: [0, 0, 0]
            });
        });

        test('with selected card after card', async function () {
            await focusEditor(page);
            await page.keyboard.type('---');
            await page.keyboard.type('---');
            await page.click('[data-lexical-decorator]:nth-of-type(2) hr');

            await assertHTML(page, html`
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="false" data-kg-card="horizontalrule">
                        <hr>
                    </div>
                </div>
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="true" data-kg-card="horizontalrule">
                        <hr>
                    </div>
                </div>
                <p><br></p>
            `);

            await page.keyboard.press('Backspace');

            await assertHTML(page, html`
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="true" data-kg-card="horizontalrule">
                        <hr>
                    </div>
                </div>
                <p><br></p>
            `);
        });

        test('with selected card as first section followed by paragraph', async function () {
            await focusEditor(page);
            await page.keyboard.type('---');
            await page.keyboard.type('Testing');
            await page.click('hr');
            await page.keyboard.press('Backspace');

            await assertHTML(page, html`
                <p><span data-lexical-text="true">Testing</span></p>
            `);

            await assertSelection(page, {
                anchorOffset: 0,
                anchorPath: [0, 0, 0],
                focusOffset: 0,
                focusPath: [0, 0, 0]
            });
        });

        test('with selected card as first section followed by card', async function () {
            await focusEditor(page);
            await page.keyboard.type('---');
            await page.keyboard.type('---');
            await page.click('hr');
            await page.keyboard.press('Backspace');

            await assertHTML(page, html`
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="true" data-kg-card="horizontalrule">
                        <hr>
                    </div>
                </div>
                <p><br></p>
            `);
        });

        test('with selected card as only node', async function () {
            await focusEditor(page);
            await page.keyboard.type('---');
            await page.keyboard.press('Backspace');
            await page.keyboard.press('Backspace');

            await assertHTML(page, html`
                <p><br></p>
            `);
        });

        // deletes empty paragraph, selects card
        test('on empty paragraph after card', async function () {
            await focusEditor(page);
            await page.keyboard.type('---');
            await expect(page.locator('[data-kg-card="horizontalrule"]')).toBeVisible();
            await page.keyboard.press('Enter');
            await page.keyboard.type('Populated paragraph after empty paragraph');
            await page.keyboard.press('ArrowUp');
            await page.waitForTimeout(50);

            // sanity check - cursor is on empty paragraph
            await assertSelection(page, {
                anchorOffset: 0,
                anchorPath: [1],
                focusOffset: 0,
                focusPath: [1]
            });

            await page.keyboard.press('Backspace');

            // wait for the card to be selected after backspace removes the empty paragraph
            await expect(page.locator('[data-kg-card="horizontalrule"]')).toHaveAttribute('data-kg-card-selected', 'true');

            await assertHTML(page, html`
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="true" data-kg-card="horizontalrule">
                        <hr>
                    </div>
                </div>
                <p><span data-lexical-text="true">Populated paragraph after empty paragraph</span></p>
            `);
        });

        // deletes card, keeps selection at beginning of paragraph
        test('at beginning of paragraph after card', async function () {
            await focusEditor(page);
            await page.keyboard.type('First paragraph');
            await page.keyboard.press('Enter');
            await page.keyboard.type('---');
            // Wait for HR card to be created before typing
            await expect(page.locator('[data-kg-card="horizontalrule"]')).toBeVisible();
            await page.keyboard.type('Second paragraph');
            for (let i = 0; i < 'Second paragraph'.length; i++) {
                await page.keyboard.press('ArrowLeft');
            }
            // Wait for selection to settle after arrow key navigation
            await page.waitForTimeout(50);

            await assertHTML(page, html`
                <p><span data-lexical-text="true">First paragraph</span></p>
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="false" data-kg-card="horizontalrule">
                        <hr>
                    </div>
                </div>
                <p><span data-lexical-text="true">Second paragraph</span></p>
            `);

            // sanity check - cursor is at beginning of second paragraph
            await assertSelection(page, {
                anchorOffset: 0,
                anchorPath: [2, 0, 0],
                focusOffset: 0,
                focusPath: [2, 0, 0]
            });

            await page.keyboard.press('Backspace');

            await assertHTML(page, html`
                <p><span data-lexical-text="true">First paragraph</span></p>
                <p><span data-lexical-text="true">Second paragraph</span></p>
            `);

            await assertSelection(page, {
                anchorOffset: 0,
                anchorPath: [1, 0, 0],
                focusOffset: 0,
                focusPath: [1, 0, 0]
            });
        });

        test('at start of list after a card', async function () {
            await focusEditor(page);
            await page.keyboard.type('---');
            await page.keyboard.type('* Test');

            await assertHTML(page, html`
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="false" data-kg-card="horizontalrule">
                        <hr>
                    </div>
                </div>
                <ul>
                    <li><span data-lexical-text="true">Test</span></li>
                </ul>
            `);

            await page.keyboard.press('ArrowLeft');
            await page.keyboard.press('ArrowLeft');
            await page.keyboard.press('ArrowLeft');
            await page.keyboard.press('ArrowLeft');
            await page.keyboard.press('Backspace');

            await assertHTML(page, html`
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="false" data-kg-card="horizontalrule">
                        <hr>
                    </div>
                </div>
                <p><span data-lexical-text="true">Test</span></p>
            `);
        });

        test('at start of a quote block after a card', async function () {
            await focusEditor(page);
            await page.keyboard.type('---');
            await page.keyboard.type('> Test');

            await assertHTML(page, html`
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="false" data-kg-card="horizontalrule">
                        <hr>
                    </div>
                </div>
                <blockquote><span data-lexical-text="true">Test</span></blockquote>
            `);

            await page.keyboard.press('ArrowLeft');
            await page.keyboard.press('ArrowLeft');
            await page.keyboard.press('ArrowLeft');
            await page.keyboard.press('ArrowLeft');
            await page.keyboard.press('Backspace');

            await assertHTML(page, html`
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="false" data-kg-card="horizontalrule">
                        <hr>
                    </div>
                </div>
                <p><span data-lexical-text="true">Test</span></p>
            `);
        });

        test('at start of an aside after a card', async function () {
            await focusEditor(page);
            await page.keyboard.type('---');
            await page.keyboard.type('> Test');
            await page.keyboard.press('Control+q');

            await assertHTML(page, html`
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="false" data-kg-card="horizontalrule">
                        <hr>
                    </div>
                </div>
                <aside><span data-lexical-text="true">Test</span></aside>
            `);

            await page.keyboard.press('ArrowLeft');
            await page.keyboard.press('ArrowLeft');
            await page.keyboard.press('ArrowLeft');
            await page.keyboard.press('ArrowLeft');
            await page.keyboard.press('Backspace');

            await assertHTML(page, html`
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="false" data-kg-card="horizontalrule">
                        <hr>
                    </div>
                </div>
                <p><span data-lexical-text="true">Test</span></p>
            `);
        });
    });

    test.describe('DELETE', function () {
        test('with selected card before paragraph', async function () {
            await focusEditor(page);
            await page.keyboard.type('---');
            await page.keyboard.type('Testing');
            await page.click('hr');

            await assertHTML(page, html`
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="true" data-kg-card="horizontalrule">
                        <hr>
                    </div>
                </div>
                <p><span data-lexical-text="true">Testing</span></p>
            `);

            await page.keyboard.press('Delete');

            await assertHTML(page, html`
                <p><span data-lexical-text="true">Testing</span></p>
            `);

            await assertSelection(page, {
                anchorOffset: 0,
                anchorPath: [0, 0, 0],
                focusOffset: 0,
                focusPath: [0, 0, 0]
            });
        });

        test('with selected card before card', async function () {
            await focusEditor(page);
            await page.keyboard.type('---');
            await page.keyboard.type('---');
            await page.click('hr');

            await page.keyboard.press('Delete');

            await assertHTML(page, html`
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="true" data-kg-card="horizontalrule">
                        <hr>
                    </div>
                </div>
                <p><br></p>
            `);
        });

        test('with selected card as only node', async function () {
            await focusEditor(page);
            await page.keyboard.type('---');
            await page.keyboard.press('Backspace');
            await page.keyboard.press('Delete');

            await assertHTML(page, html`
                <p><br></p>
            `);
        });

        // deletes paragraph and selects card
        test('on empty paragraph before card', async function () {
            await focusEditor(page);
            await page.keyboard.press('Enter');
            await page.keyboard.type('---');
            await page.keyboard.press('ArrowUp');
            await page.keyboard.press('ArrowUp');

            await assertHTML(page, html`
                <p><br></p>
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="false" data-kg-card="horizontalrule">
                        <hr>
                    </div>
                </div>
                <p><br></p>
            `);

            await assertSelection(page, {
                anchorOffset: 0,
                anchorPath: [0],
                focusOffset: 0,
                focusPath: [0]
            });

            await page.keyboard.press('Delete');

            await assertHTML(page, html`
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="true" data-kg-card="horizontalrule">
                        <hr>
                    </div>
                </div>
                <p><br></p>
            `);

            await page.keyboard.press('Delete');

            await assertHTML(page, html`
                <p><br></p>
            `);

            await assertSelection(page, {
                anchorOffset: 0,
                anchorPath: [0],
                focusOffset: 0,
                focusPath: [0]
            });
        });

        // deletes card, keeping caret at end of paragraph
        test('at end of paragraph before card', async function () {
            await focusEditor(page);
            await page.keyboard.type('First paragraph');
            await page.keyboard.press('Enter');
            await page.keyboard.type('---');
            await expect(page.locator('[data-kg-card="horizontalrule"]')).toBeVisible();
            await page.keyboard.type('Second paragraph');
            await page.click('[data-lexical-editor] > p:first-of-type');
            await page.keyboard.press('End');
            // Wait for selection to be registered in Chrome for Testing
            await page.waitForTimeout(50);

            await assertSelection(page, {
                anchorOffset: 15,
                anchorPath: [0, 0, 0],
                focusOffset: 15,
                focusPath: [0, 0, 0]
            });

            await page.keyboard.press('Delete');

            await assertHTML(page, html`
                <p><span data-lexical-text="true">First paragraph</span></p>
                <p><span data-lexical-text="true">Second paragraph</span></p>
            `);

            await assertSelection(page, {
                anchorOffset: 15,
                anchorPath: [0, 0, 0],
                focusOffset: 15,
                focusPath: [0, 0, 0]
            });

            await page.keyboard.press('Delete');

            await assertHTML(page, html`
                <p><span data-lexical-text="true">First paragraphSecond paragraph</span></p>
            `);
        });

        test('at start of formatted text in paragraph before card', async function () {
            fixmeInFirefox(FIREFOX_FAILURES.notInvestigated);
            await focusEditor(page);
            await page.keyboard.type('Before ');
            await page.keyboard.press(`${ctrlOrCmd(page)}+i`);
            await page.keyboard.type('italic');
            await page.keyboard.press(`${ctrlOrCmd(page)}+i`);
            await page.keyboard.type(' after');
            await page.keyboard.press('Enter');
            await page.keyboard.type('---');

            await assertHTML(page, html`
                <p>
                    <span data-lexical-text="true">Before </span>
                    <em data-lexical-text="true">italic</em>
                    <span data-lexical-text="true"> after</span>
                </p>
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="false" data-kg-card="horizontalrule">
                    </div>
                </div>
                <p><br></p>
            `, {ignoreCardContents: true});

            await page.locator('em').click({position: {x: 0, y: 0}});

            await assertSelection(page, {
                anchorOffset: 7,
                anchorPath: [0, 0, 0],
                focusOffset: 7,
                focusPath: [0, 0, 0]
            });

            await page.keyboard.press('Delete');

            await assertHTML(page, html`
                <p>
                    <span data-lexical-text="true">Before </span>
                    <em data-lexical-text="true">talic</em>
                    <span data-lexical-text="true"> after</span>
                </p>
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="false" data-kg-card="horizontalrule">
                    </div>
                </div>
                <p><br></p>
            `, {ignoreCardContents: true});
        });
    });

    // this behaviour changes between mac and windows
    test.describe.skip('CMD+BACKSPACE', function () {
        test('on an populated paragraph after a card', async function () {
            await focusEditor(page);
            await page.keyboard.type('---');
            await page.keyboard.type('Some content');

            await page.keyboard.press(`${ctrlOrCmd(page)}+Backspace`);

            await assertHTML(page, html`
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="true" data-kg-card="horizontalrule">
                        <hr>
                    </div>
                </div>
            `);
        });

        test('on the first line of a multi-line paragraph after a card', async function () {
            await focusEditor(page);
            await page.keyboard.type('---');
            await page.keyboard.type('Some content');
            await page.keyboard.press('Shift+Enter');
            await page.keyboard.press('Shift+Enter');
            await page.keyboard.type('Some more content');
            await page.keyboard.press('ArrowUp');
            await page.keyboard.press('ArrowUp');

            await page.keyboard.press(`${ctrlOrCmd(page)}+Backspace`);

            await assertHTML(page, html`
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card-editing="false" data-kg-card-selected="false" data-kg-card="horizontalrule">
                        <hr>
                    </div>
                </div>
                <p>
                    <br />
                    <br />
                    <span data-lexical-text="true">Some more content</span>
                </p>
            `);
        });
    });

    // With a card selected there is no caret, so the browser would put typed text where it likes.
    // Lexical types it into a paragraph of its own after the card (facebook/lexical#9845, #9876,
    // #9904), reusing an empty paragraph there.
    test.describe('typing with a selected card', function () {
        test('types into a new paragraph after the card', async function () {
            await focusEditor(page);
            await page.keyboard.type('First');
            await page.keyboard.press('Enter');
            await page.keyboard.type('---');
            await page.keyboard.type('After');
            await page.click('hr');
            await expect(page.locator('[data-kg-card="horizontalrule"]')).toHaveAttribute('data-kg-card-selected', 'true');

            await page.keyboard.type('xy');

            await assertHTML(page, html`
                <p><span data-lexical-text="true">First</span></p>
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card="horizontalrule" data-kg-card-editing="false" data-kg-card-selected="false"></div>
                </div>
                <p><span data-lexical-text="true">xy</span></p>
                <p><span data-lexical-text="true">After</span></p>
            `, {ignoreCardContents: true});
        });

        test('types into a new paragraph after a card that ends the document', async function () {
            await focusEditor(page);
            await page.keyboard.type('First');
            await page.keyboard.press('Enter');
            await page.keyboard.type('---');
            await page.keyboard.press('Backspace');
            await page.click('hr');
            await expect(page.locator('[data-kg-card="horizontalrule"]')).toHaveAttribute('data-kg-card-selected', 'true');

            await page.keyboard.type('xy');

            await assertHTML(page, html`
                <p><span data-lexical-text="true">First</span></p>
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card="horizontalrule" data-kg-card-editing="false" data-kg-card-selected="false"></div>
                </div>
                <p><span data-lexical-text="true">xy</span></p>
            `, {ignoreCardContents: true});
        });

        test('types into the empty paragraph after the card', async function () {
            await focusEditor(page);
            await page.keyboard.type('First');
            await page.keyboard.press('Enter');
            await page.keyboard.type('---');
            // an empty paragraph between the card and "After"
            await page.keyboard.press('Enter');
            await page.keyboard.type('After');
            await page.click('hr');
            await expect(page.locator('[data-kg-card="horizontalrule"]')).toHaveAttribute('data-kg-card-selected', 'true');

            await page.keyboard.type('xy');

            await assertHTML(page, html`
                <p><span data-lexical-text="true">First</span></p>
                <div data-lexical-decorator="true" contenteditable="false">
                    <div data-kg-card="horizontalrule" data-kg-card-editing="false" data-kg-card-selected="false"></div>
                </div>
                <p><span data-lexical-text="true">xy</span></p>
                <p><span data-lexical-text="true">After</span></p>
            `, {ignoreCardContents: true});
        });
    });

    // Lexical deletes a selected node itself for any key that reaches its delete handling,
    // so each key must reach Koenig's card deletion, which keeps the caret beside the card
    test.describe('delete keys with a selected card', function () {
        const backwardKeys = ['Backspace', 'Shift+Backspace'];
        const forwardKeys = ['Delete'];
        if (isMac()) {
            backwardKeys.push('Control+KeyH', 'Meta+Backspace');
            forwardKeys.push('Control+KeyD', 'Meta+Delete');
        }

        for (const [keys, direction] of [[backwardKeys, 'backward'], [forwardKeys, 'forward']] as const) {
            for (const key of keys) {
                test(`${key} deletes the card and keeps the caret ${direction === 'backward' ? 'before' : 'after'} it`, async function () {
                    await focusEditor(page);
                    await page.keyboard.type('Before');
                    await page.keyboard.press('Enter');
                    await page.keyboard.type('---');
                    await page.keyboard.type('After');
                    await page.click('hr');
                    await expect(page.locator('[data-kg-card="horizontalrule"]')).toHaveAttribute('data-kg-card-selected', 'true');

                    await page.keyboard.press(key);
                    await page.keyboard.type('X');

                    const expected = direction === 'backward' ? ['BeforeX', 'After'] : ['Before', 'XAfter'];
                    await assertHTML(page, html`
                        <p><span data-lexical-text="true">${expected[0]}</span></p>
                        <p><span data-lexical-text="true">${expected[1]}</span></p>
                    `);
                });
            }
        }

        // Lexical matches shortcut modifiers exactly, so on macOS it doesn't treat
        // these as delete keys, and nothing deletes a selected card
        for (const key of ['Control+Backspace', 'Control+Delete']) {
            test(`${key} leaves the card on macOS`, async function () {
                test.skip(!isMac());
                await focusEditor(page);
                await page.keyboard.type('Before');
                await page.keyboard.press('Enter');
                await page.keyboard.type('---');
                await page.keyboard.type('After');
                await page.click('hr');
                await expect(page.locator('[data-kg-card="horizontalrule"]')).toHaveAttribute('data-kg-card-selected', 'true');

                await page.keyboard.press(key);

                await expect(page.locator('[data-kg-card="horizontalrule"]')).toHaveAttribute('data-kg-card-selected', 'true');
            });
        }

        // Chrome on Linux and Windows treats Shift+Delete as Cut, like Ctrl+X
        test('Shift+Delete cuts the card on Linux and Windows', async function () {
            test.skip(isMac());
            await focusEditor(page);
            await page.keyboard.type('Before');
            await page.keyboard.press('Enter');
            await page.keyboard.type('---');
            await page.keyboard.type('After');
            await page.click('hr');
            await expect(page.locator('[data-kg-card="horizontalrule"]')).toHaveAttribute('data-kg-card-selected', 'true');

            await page.keyboard.press('Shift+Delete');
            await expect(page.locator('[data-kg-card="horizontalrule"]')).toHaveCount(0);

            await page.keyboard.press(`${ctrlOrCmd(page)}+KeyV`);
            await expect(page.locator('[data-kg-card="horizontalrule"]')).toHaveCount(1);
        });
    });

    test.describe('CMD+ENTER', function () {
        test('with a non-edit-mode card selected', async function () {
            await focusEditor(page);
            await page.keyboard.type('---');
            await page.click('hr');

            await expect(await page.locator('[data-kg-card-selected="true"]')).not.toBeNull();

            await page.keyboard.press('Meta+Enter');

            // card does not enter edit mode
            await expect(await page.locator('[data-kg-card-selected="true"]')).not.toBeNull();
            await expect(await page.locator('[data-kg-card-editing="false"]')).not.toBeNull();
        });

        test('with an edit-mode card selected', async function () {
            fixmeInFirefox(FIREFOX_FAILURES.codeCardShortcut);
            await focusEditor(page);
            await page.keyboard.type('``` ');
            await page.waitForSelector('[data-kg-card="codeblock"] .cm-editor');
            await page.keyboard.type('import React from "react"');
            await page.click('[data-kg-card="codeblock"]');

            expect(await page.locator('[data-kg-card-selected="true"]')).not.toBeNull();
            expect(await page.locator('[data-kg-card-editing="true"]')).not.toBeNull();

            await page.keyboard.press('Meta+Enter');

            // card exits edit mode
            expect(await page.locator('[data-kg-card-selected="true"]')).not.toBeNull();
            expect(await page.locator('[data-kg-card-editing="false"]')).not.toBeNull();

            await page.keyboard.press('Meta+Enter');

            // card enters edit mode
            expect(await page.locator('[data-kg-card-selected="true"]')).not.toBeNull();
            expect(await page.locator('[data-kg-card-editing="true"]')).not.toBeNull();
        });

        test('cursor position when deselecting empty card with nested editor', async function () {
            // Focus/cursor position was not correct when a card with a nested editor was deselected+removed,
            // an extra reset was occurring putting the cursor at the start of the document.
            // See https://github.com/TryGhost/Product/issues/3430
            await focusEditor(page);
            await page.keyboard.type('Testing');
            await page.keyboard.press('Enter');
            await insertCard(page, {cardName: 'product'});
            await page.keyboard.press('Meta+Enter');

            // focus is on blank paragraph that's left after empty card is removed
            await assertSelection(page, {
                anchorOffset: 0,
                anchorPath: [1],
                focusOffset: 0,
                focusPath: [1]
            });
        });
    });

    test.describe('ESCAPE', function () {
        test('with an edit mode card that is not empty', async function () {
            await focusEditor(page);
            await page.keyboard.type('``` ');
            await page.waitForSelector('[data-kg-card="codeblock"]');
            await page.keyboard.type('import React from "react"');

            expect(await page.locator('[data-kg-card-selected="true"]')).not.toBeNull();
            expect(await page.locator('[data-kg-card-editing="true"]')).not.toBeNull();

            await page.keyboard.press('Escape');

            // card exits edit mode
            expect(await page.locator('[data-kg-card-selected="true"]')).not.toBeNull();
            expect(await page.locator('[data-kg-card-editing="false"]')).not.toBeNull();

            // card is still able to re-enter edit mode with CMD+ENTER
            await page.keyboard.press('Meta+Enter');

            expect(await page.locator('[data-kg-card-selected="true"]')).not.toBeNull();
            expect(await page.locator('[data-kg-card-editing="true"]')).not.toBeNull();
        });

        test('with an edit mode card that is empty', async function () {
            fixmeInFirefox(FIREFOX_FAILURES.codeCardShortcut);
            await focusEditor(page);
            await page.keyboard.type('``` ');
            await page.waitForSelector('[data-kg-card="codeblock"]');

            expect(await page.locator('[data-kg-card-selected="true"]')).not.toBeNull();
            expect(await page.locator('[data-kg-card-editing="true"]')).not.toBeNull();

            await page.keyboard.press('Escape');

            // card is removed leaving the empty paragraph
            await assertHTML(page, html`
                <p><br></p>
            `);

            // paragraph is selected
            await assertSelection(page, {
                anchorOffset: 0,
                anchorPath: [0],
                focusOffset: 0,
                focusPath: [0]
            });
        });

        test('with an edit mode card that is empty before existing content', async function () {
            fixmeInFirefox(FIREFOX_FAILURES.codeCardShortcut);
            await focusEditor(page);
            await page.keyboard.press('Enter');
            await page.keyboard.type('Testing');
            await page.keyboard.press('ArrowUp');
            await page.keyboard.type('``` ');
            await page.waitForSelector('[data-kg-card="codeblock"]');

            expect(await page.locator('[data-kg-card-selected="true"]')).not.toBeNull();
            expect(await page.locator('[data-kg-card-editing="true"]')).not.toBeNull();

            await page.keyboard.press('Escape');

            // card is removed leaving the existing paragraph
            await assertHTML(page, html`
                <p><span data-lexical-text="true">Testing</span></p>
            `);

            // cursor is at beginning of trailing paragraph
            await assertSelection(page, {
                anchorOffset: 0,
                anchorPath: [0, 0, 0],
                focusOffset: 0,
                focusPath: [0, 0, 0]
            });
        });

        test('with an edit mode card that is empty before another card', async function () {
            fixmeInFirefox(FIREFOX_FAILURES.codeCardShortcut);
            await focusEditor(page);
            await page.keyboard.press('Enter');
            await page.keyboard.type('---');
            await page.keyboard.press('ArrowUp');
            await page.keyboard.press('ArrowUp');
            await page.keyboard.type('``` ');
            await page.waitForSelector('[data-kg-card="codeblock"]');

            expect(await page.locator('[data-kg-card-selected="true"]')).not.toBeNull();
            expect(await page.locator('[data-kg-card-editing="true"]')).not.toBeNull();

            await page.keyboard.press('Escape');

            // card is removed leaving the existing card
            await assertHTML(page, html`
                <div data-lexical-decorator="true" contenteditable="false">
                    <div
                        data-kg-card-editing="false"
                        data-kg-card-selected="true"
                        data-kg-card="horizontalrule"
                    >
                        <hr />
                    </div>
                </div>
                <p><br /></p>
            `);

            // test editor does actually have focus by trying to move the caret
            await page.keyboard.press('ArrowDown');

            await assertSelection(page, {
                anchorOffset: 0,
                anchorPath: [1],
                focusOffset: 0,
                focusPath: [1]
            });
        });
    });

    test.describe('SELECTION', function () {
        test('shift+down does not put card in selected state', async function () {
            await focusEditor(page);
            await page.keyboard.type('First');
            await page.keyboard.press('Enter');
            await page.keyboard.type('---');
            await expect(page.locator('[data-kg-card="horizontalrule"]')).toBeVisible();
            await page.keyboard.type('Second');
            await page.keyboard.press('ArrowUp');
            await page.keyboard.press('ArrowUp');
            await page.keyboard.press('ArrowUp');
            await page.keyboard.press('Home');
            // Wait for selection to be registered in Chrome for Testing
            await page.waitForTimeout(50);

            // sanity check
            await assertSelection(page, {
                anchorPath: [0, 0, 0],
                anchorOffset: 0,
                focusPath: [0, 0, 0],
                focusOffset: 0
            });

            await page.keyboard.down('Shift');
            await page.keyboard.press('ArrowDown');
            await page.keyboard.press('ArrowDown');
            await page.keyboard.up('Shift');
            // Wait for selection to be registered in Chrome for Testing
            await page.waitForTimeout(50);

            // offsets are based on the root node offset
            // anchorOffset can be 0 or 1 depending on how Chrome resolves
            // the root-level selection (paragraph vs decorator boundary)
            await assertSelection(page, {
                anchorPath: [],
                anchorOffset: [0, 1],
                focusPath: [],
                focusOffset: 2
            });
            // this is a range selection, so the card is not explicitly selected
            await expect(page.locator('[data-kg-card-selected="true"]')).not.toBeVisible();
        });

        test('shift+up does not put card in selected state', async function () {
            await focusEditor(page);
            await page.keyboard.type('First');
            await page.keyboard.press('Enter');
            await page.keyboard.type('---');
            await page.keyboard.type('Second');

            // sanity check
            await assertSelection(page, {
                anchorPath: [2, 0, 0],
                anchorOffset: 6,
                focusPath: [2, 0, 0],
                focusOffset: 6
            });

            await page.keyboard.down('Shift');
            await page.keyboard.press('ArrowUp');
            await page.keyboard.press('ArrowUp');
            await page.keyboard.up('Shift');

            // offsets are based on the root node offset
            await assertSelection(page, {
                anchorPath: [],
                anchorOffset: 3,
                focusPath: [],
                focusOffset: 1
            });
            // this is a range selection, so the card is not explicitly selected
            await expect(page.locator('[data-kg-card-selected="true"]')).not.toBeVisible();
        });
    });

    test.describe('CMD+UP', function () {
        test('with selected card and plain text at top', async function () {
            await focusEditor(page);
            await page.keyboard.type('First');
            await page.keyboard.press('Enter');
            await page.keyboard.type('---');
            await page.keyboard.type('Second');
            await page.keyboard.press('ArrowUp');

            await page.keyboard.press('Meta+ArrowUp');

            await assertSelection(page, {
                anchorPath: [0, 0, 0],
                anchorOffset: 0,
                focusPath: [0, 0, 0],
                focusOffset: 0
            });
        });

        test('with selected card and card at top', async function () {
            await focusEditor(page);
            await page.keyboard.type('---');
            await page.keyboard.type('---');
            await page.keyboard.press('ArrowUp');

            await page.keyboard.press('Meta+ArrowUp');

            await assertHTML(page, html`
                <div data-lexical-decorator="true" contenteditable="false">
                    <div
                        data-kg-card-editing="false"
                        data-kg-card-selected="true"
                        data-kg-card="horizontalrule"
                    >
                        <hr />
                    </div>
                </div>
                <div data-lexical-decorator="true" contenteditable="false">
                    <div
                        data-kg-card-editing="false"
                        data-kg-card-selected="false"
                        data-kg-card="horizontalrule"
                    >
                        <hr />
                    </div>
                </div>
                <p><br /></p>
            `);
        });

        test('with caret in text and card at top', async function () {
            await focusEditor(page);
            await page.keyboard.type('---');
            await page.keyboard.type('First');
            await page.keyboard.press('Enter');
            await page.keyboard.type('Second');

            await page.keyboard.press('Meta+ArrowUp');

            await assertHTML(page, html`
                <div data-lexical-decorator="true" contenteditable="false">
                    <div
                        data-kg-card-editing="false"
                        data-kg-card-selected="true"
                        data-kg-card="horizontalrule"
                    >
                        <hr />
                    </div>
                </div>
                <p><span data-lexical-text="true">First</span></p>
                <p><span data-lexical-text="true">Second</span></p>
            `);
        });
    });

    test.describe('CMD+DOWN', function () {
        test('with selected card and plain text at bottom', async function () {
            await focusEditor(page);
            await page.keyboard.type('First');
            await page.keyboard.press('Enter');
            await page.keyboard.type('---');
            await page.keyboard.type('Second');
            await page.keyboard.press('ArrowUp');

            await page.keyboard.press('Meta+ArrowDown');

            await assertSelection(page, {
                anchorPath: [2, 0, 0],
                anchorOffset: 6,
                focusPath: [2, 0, 0],
                focusOffset: 6
            });
        });

        test('with selected card and card at bottom', async function () {
            await focusEditor(page);
            await page.keyboard.type('---');
            await page.keyboard.type('---');
            await page.keyboard.press('Backspace');
            await page.keyboard.press('ArrowUp');

            await page.keyboard.press('Meta+ArrowDown');

            await assertHTML(page, html`
                <div data-lexical-decorator="true" contenteditable="false">
                    <div
                        data-kg-card-editing="false"
                        data-kg-card-selected="false"
                        data-kg-card="horizontalrule"
                    >
                        <hr />
                    </div>
                </div>
                <div data-lexical-decorator="true" contenteditable="false">
                    <div
                        data-kg-card-editing="false"
                        data-kg-card-selected="true"
                        data-kg-card="horizontalrule"
                    >
                        <hr />
                    </div>
                </div>
            `);
        });

        test('with caret in text and card at bottom', async function () {
            await focusEditor(page);
            await page.keyboard.type('First');
            await page.keyboard.press('Enter');
            await page.keyboard.type('Second');
            await page.keyboard.press('Enter');
            await page.keyboard.type('---');
            await page.keyboard.press('Backspace');
            await page.keyboard.press('ArrowUp');
            await page.keyboard.press('ArrowUp');
            await page.keyboard.press('ArrowUp');

            await page.keyboard.press('Meta+ArrowDown');

            await assertHTML(page, html`
                <p><span data-lexical-text="true">First</span></p>
                <p><span data-lexical-text="true">Second</span></p>
                <div data-lexical-decorator="true" contenteditable="false">
                    <div
                        data-kg-card-editing="false"
                        data-kg-card-selected="true"
                        data-kg-card="horizontalrule"
                    >
                        <hr />
                    </div>
                </div>
            `);
        });
    });

    test.describe('captions', function () {
        // we had a bug where the caption would steal focus when typing in any
        // other card, resulting in the typed text being inserted into the caption
        test('do not steal focus when not selected', async function () {
            fixmeInFirefox(FIREFOX_FAILURES.captionFocus);
            await focusEditor(page);
            await page.keyboard.type('/image https://example.com/image.jpg');
            await page.waitForSelector('[data-kg-card-menu-item="Image"][data-kg-cardmenu-selected="true"]');
            await page.keyboard.press('Enter');
            await page.waitForSelector('[data-kg-card="image"]');
            await page.keyboard.type('Caption value');

            await expect(page.locator('[data-kg-card="image"] figcaption [data-kg="editor"]')).toHaveText('Caption value');

            await page.keyboard.press('Meta+Enter');
            await page.keyboard.type('``` ');
            await page.waitForSelector('[data-kg-card="codeblock"]');
            await expect(page.locator('[data-kg-card="codeblock"] .cm-editor')).toBeVisible();
            await page.locator('[data-kg-card="codeblock"] .cm-content').click();
            await page.keyboard.type('Code content');

            await expect(page.locator('[data-kg-card="image"] figcaption [data-kg="editor"]')).toHaveText('Caption value');
            await expect(page.locator('[data-kg-card="codeblock"] .cm-line')).toHaveText('Code content');
        });
    });

    test.describe('inner editors', function () {
        test('can use the delete key to remove text', async function () {
            fixmeInFirefox(FIREFOX_FAILURES.captionFocus);
            await focusEditor(page);
            await page.keyboard.type('/image https://example.com/image.jpg');
            await page.waitForSelector('[data-kg-card-menu-item="Image"][data-kg-cardmenu-selected="true"]');
            await page.keyboard.press('Enter');
            await page.waitForSelector('[data-kg-card="image"]');
            await page.keyboard.type('Caption value');
            await page.keyboard.press('ArrowLeft');
            // await page.keyboard.press('Fn+Backspace'); // note: this is the delete key for macs, but playwright doesn't recognize "Fn" even when running on a mac :(
            await page.keyboard.press('Delete');

            await expect(page.locator('[data-kg-card="image"] figcaption [data-kg="editor"]')).toHaveText('Caption valu');
        });

        test.describe('codemirror', function () {
            // Skipped because CodeMirror does not pick up the copy/paste properly inside Playwright - manual testing is working
            test.skip('can copy/paste', async function () {
                await focusEditor(page);
                await insertCard(page, {cardName: 'html'});

                // waiting for html editor
                await expect(await page.locator('.cm-content[contenteditable="true"]')).toBeVisible();

                await page.keyboard.type('Testing', {delay: 10});
                await page.waitForTimeout(100);
                await page.keyboard.press(`${ctrlOrCmd(page)}+KeyA`);
                await page.waitForTimeout(100);
                await page.keyboard.press(`${ctrlOrCmd(page)}+KeyC`);
                await page.waitForTimeout(100);
                await page.keyboard.press(`${ctrlOrCmd(page)}+KeyV`);
                await page.waitForTimeout(100);
                await page.keyboard.press(`${ctrlOrCmd(page)}+KeyV`);
                await page.waitForTimeout(100);

                await assertHTML(page, html`
                    <div data-lexical-decorator="true" contenteditable="false">
                        <div><svg></svg></div>
                        <div data-kg-card-editing="true" data-kg-card-selected="true" data-kg-card="html">
                            <div>
                                <div>
                                    <div>
                                        <div aria-live="polite"></div>
                                        <div tabindex="-1">
                                            <div aria-hidden="true">
                                                <div>
                                                    <div>9</div>
                                                    <div>1</div>
                                                </div>
                                            </div>
                                            <div spellcheck="false" autocorrect="off" autocapitalize="off" translate="no"
                                                contenteditable="true" role="textbox" aria-multiline="true" data-language="html">
                                                <div>Testing</div>
                                            </div>
                                            <div aria-hidden="true">
                                                <div></div>
                                            </div>
                                            <div aria-hidden="true"></div>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                    <p><br /></p>
                `, {ignoreCardContents: false});
            });
        });

        test('entering edit mode on a card does not scroll when other cards have nested editors', async function () {
            // Build content with a CTA card at the top, many paragraphs to
            // create scroll distance, and another CTA card at the bottom.
            // Cards are pre-loaded so they haven't been through an edit cycle
            // (their nested editor autoFocus initial state stays true).
            // Before the fix, the global isEditingCard flag caused ALL nested
            // editors with shouldFocus=true to fire their focus effect when any
            // card entered edit mode, causing a scroll jump as the nested editor
            // further down the page transiently grabbed focus.
            const ctaCard = {
                type: 'call-to-action',
                backgroundColor: 'green',
                buttonColor: '#F0F0F0',
                buttonText: 'Click me',
                buttonTextColor: '#000000',
                buttonUrl: '',
                hasImage: false,
                hasSponsorLabel: true,
                sponsorLabel: '<p><span style="white-space: pre-wrap;">SPONSORED</span></p>',
                layout: 'minimal',
                showButton: true,
                showDividers: true,
                textValue: '<p><span style="white-space: pre-wrap;">CTA content</span></p>'
            };

            const children = [{...ctaCard}];

            for (let i = 0; i < 30; i++) {
                children.push({
                    children: [{
                        detail: 0,
                        format: 0,
                        mode: 'normal',
                        style: '',
                        text: `Line ${i + 1} of filler content to create scroll distance`,
                        type: 'text',
                        version: 1
                    }],
                    direction: 'ltr',
                    format: '',
                    indent: 0,
                    type: 'paragraph',
                    version: 1
                });
            }

            children.push({...ctaCard});

            const contentParam = encodeURIComponent(JSON.stringify({
                root: {
                    children,
                    direction: null,
                    format: '',
                    indent: 0,
                    type: 'root',
                    version: 1
                }
            }));

            await initialize({page, uri: `/#/?content=${contentParam}`});

            // Select the first card (already in viewport at the top)
            const firstCard = page.locator('[data-kg-card="call-to-action"]').first();
            await firstCard.click();
            await expect(firstCard).toHaveAttribute('data-kg-card-selected', 'true');

            // Scroll position should be at the top
            const scrollBefore = await getScrollPosition(page);
            expect(scrollBefore).toBe(0);

            // Start monitoring for any scroll movement
            await page.evaluate(() => {
                const container = document.querySelector('.h-full.overflow-auto');
                window._scrollStartPosition = container.scrollTop;
                window._maxScrollDeviation = 0;
                window._scrollHandler = () => {
                    const deviation = Math.abs(container.scrollTop - window._scrollStartPosition);
                    if (deviation > window._maxScrollDeviation) {
                        window._maxScrollDeviation = deviation;
                    }
                };
                container.addEventListener('scroll', window._scrollHandler);
            });

            // Enter edit mode on the first card — the second card's nested
            // editor is far below the viewport so any transient focus grab
            // would cause a large downward scroll jump
            await firstCard.click();
            await expect(firstCard).toHaveAttribute('data-kg-card-editing', 'true');

            // Check no scroll movement occurred (even transiently)
            const maxDeviation = await page.evaluate(() => {
                const container = document.querySelector('.h-full.overflow-auto');
                container.removeEventListener('scroll', window._scrollHandler);
                return window._maxScrollDeviation;
            });

            expect(maxDeviation).toBe(0);
        });
    });
});
