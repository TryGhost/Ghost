import {dragMouse, dragTouch, endTouch, focusEditor, initialize, insertCard} from '../utils/e2e';
import {expect, test} from '@playwright/test';
import type {Page} from '@playwright/test';

test.describe('Touch drag and drop', async function () {
    let page: Page;

    test.beforeAll(async ({browser}) => {
        page = await browser.newPage({hasTouch: true});
    });

    test.beforeEach(async () => {
        await initialize({page});
    });

    test.afterAll(async () => {
        await page.close();
    });

    async function getRootOrder() {
        return page.evaluate(() => {
            const json = window.lexicalEditor.getEditorState().toJSON();
            return json.root.children.map(child => (
                child.type === 'paragraph' ? child.children.map(c => c.text).join('') : child.type
            ));
        });
    }

    async function insertDividerThenText() {
        await focusEditor(page);
        await insertCard(page, {cardName: 'divider'});
        await page.keyboard.type('First paragraph');
        await page.keyboard.press('Enter');
        await page.keyboard.type('Second paragraph');

        expect(await getRootOrder()).toEqual(['horizontalrule', 'First paragraph', 'Second paragraph']);
    }

    async function getTargetBelowFirstParagraph() {
        const first = (await page.locator('p', {hasText: 'First paragraph'}).boundingBox())!;
        return {x: first.x + 20, y: first.y + first.height * 0.75};
    }

    const handle = '[data-kg-card="horizontalrule"] [data-koenig-dnd-handle]';

    test('a selected card shows a drag handle', async function () {
        await insertDividerThenText();
        await expect(page.locator(handle)).toHaveCount(0);

        await page.locator('[data-kg-card="horizontalrule"]').tap();

        await expect(page.locator(handle)).toBeVisible();
    });

    test('dragging the handle moves the card straight away', async function () {
        await insertDividerThenText();
        await page.locator('[data-kg-card="horizontalrule"]').tap();

        const box = (await page.locator(handle).boundingBox())!;
        await dragTouch(page, {x: box.x + box.width / 2, y: box.y + box.height / 2}, await getTargetBelowFirstParagraph(), {steps: 20});

        expect(await getRootOrder()).toEqual(['First paragraph', 'horizontalrule', 'Second paragraph']);
    });

    test('the drag ghost is centred on the touch point', async function () {
        await insertDividerThenText();
        await page.locator('[data-kg-card="horizontalrule"]').tap();

        const box = (await page.locator(handle).boundingBox())!;
        const to = await getTargetBelowFirstParagraph();
        await dragTouch(page, {x: box.x + box.width / 2, y: box.y + box.height / 2}, to, {steps: 10, release: false});

        const ghost = (await page.locator('#koenig-drag-drop-ghost-container > *').boundingBox())!;
        await endTouch(page);

        expect(Math.abs(ghost.x + ghost.width / 2 - Math.round(to.x))).toBeLessThanOrEqual(1);
        expect(Math.abs(ghost.y + ghost.height / 2 - Math.round(to.y))).toBeLessThanOrEqual(1);
    });

    test('holding and dragging the card itself does not move it', async function () {
        await insertDividerThenText();
        await page.locator('[data-kg-card="horizontalrule"]').tap();

        const card = (await page.locator('[data-kg-card="horizontalrule"]').boundingBox())!;
        await dragTouch(page, {x: card.x + card.width / 3, y: card.y + card.height / 2}, await getTargetBelowFirstParagraph(), {hold: 600, steps: 20});

        await expect(page.locator('#koenig-drag-drop-ghost-container')).toBeEmpty();
        expect(await getRootOrder()).toEqual(['horizontalrule', 'First paragraph', 'Second paragraph']);
    });

    test('the handle is not shown while the card is being edited', async function () {
        await focusEditor(page);
        await insertCard(page, {cardName: 'callout'});
        await expect(page.locator('[data-kg-card="callout"]')).toHaveAttribute('data-kg-card-editing', 'true');
        await expect(page.locator('[data-kg-card="callout"] [data-koenig-dnd-handle]')).toHaveCount(0);
    });
});

test.describe('Touch drag handle position', async function () {
    // callout cards have a border and button cards don't, which moves the
    // outline relative to the card's content
    for (const cardName of ['callout', 'button']) {
        test(`is centred on the selection outline of a ${cardName} card`, async function ({browser}) {
            const page = await browser.newPage({hasTouch: true});
            await initialize({page});
            await focusEditor(page);
            await insertCard(page, {cardName});
            await page.keyboard.press('Escape');

            const card = page.locator('[data-kg-card-selected="true"]');
            const handleBox = (await card.locator('[data-koenig-dnd-handle]').boundingBox())!;
            const cardBox = (await card.boundingBox())!;

            // the outline is a 2px ring drawn just outside the card
            const outlineCentreX = cardBox.x + cardBox.width + 1;
            expect(handleBox.x + handleBox.width / 2).toBeCloseTo(outlineCentreX, 1);
            expect(handleBox.y + handleBox.height / 2).toBeCloseTo(cardBox.y + cardBox.height / 2, 1);

            await page.close();
        });
    }
});

test.describe('Touch card selection', async function () {
    test('selecting a card keeps the on-screen keyboard away until the caption is tapped', async function ({browser}) {
        const page = await browser.newPage({hasTouch: true});
        await initialize({page});
        await focusEditor(page);
        await insertCard(page, {cardName: 'divider'});
        await page.keyboard.type('Some text');

        const root = page.locator('[data-lexical-editor]').first();
        await expect(root).not.toHaveAttribute('inputmode', 'none');

        await page.locator('[data-kg-card="horizontalrule"]').tap();
        await expect(page.locator('[data-kg-card="horizontalrule"]')).toHaveAttribute('data-kg-card-selected', 'true');
        await expect(root).toHaveAttribute('inputmode', 'none');

        await page.locator('p', {hasText: 'Some text'}).tap();
        await expect(root).not.toHaveAttribute('inputmode', 'none');

        await page.close();
    });

    test('the caption of a selected card still brings up the keyboard', async function ({browser}) {
        const page = await browser.newPage({hasTouch: true});
        await initialize({page});
        await focusEditor(page);
        await page.keyboard.type('```javascript ');
        await page.waitForSelector('[data-kg-card="codeblock"] .cm-editor');
        await page.keyboard.type('code');
        await page.keyboard.press('Escape');
        await expect(page.locator('[data-kg-card="codeblock"]')).toHaveAttribute('data-kg-card-selected', 'true');

        await page.locator('[data-testid="codeblock-caption"]').tap();
        const caption = page.locator('[data-kg-card="codeblock"] figcaption [contenteditable="true"]');
        await expect(caption).toBeFocused();
        await expect(caption).not.toHaveAttribute('inputmode', 'none');

        await page.close();
    });
});

test('the drag ghost sits below and to the right of the mouse pointer', async function ({page}) {
    await initialize({page});
    await focusEditor(page);
    await insertCard(page, {cardName: 'divider'});
    await page.keyboard.type('Some text');

    const card = (await page.locator('[data-kg-card="horizontalrule"]').boundingBox())!;
    const to = {x: card.x + 100, y: card.y + 120};
    await dragMouse(page, card, {...to, width: 0, height: 0}, 'middle', 'start', false, 0, 10);

    const ghost = (await page.locator('#koenig-drag-drop-ghost-container > *').boundingBox())!;
    await page.mouse.up();

    expect(Math.round(ghost.x)).toEqual(Math.round(to.x));
    expect(Math.round(ghost.y)).toEqual(Math.round(to.y));
});

test('a mouse-only browser shows no drag handle', async function ({page}) {
    await initialize({page});
    await focusEditor(page);
    await insertCard(page, {cardName: 'divider'});
    await page.locator('[data-kg-card="horizontalrule"]').click();
    await expect(page.locator('[data-kg-card="horizontalrule"]')).toHaveAttribute('data-kg-card-selected', 'true');
    await expect(page.locator('[data-koenig-dnd-handle]')).toHaveCount(0);
});
