import {dragMouse, dragTouch, focusEditor, initialize, insertCard} from '../utils/e2e';
import {expect, test} from '@playwright/test';
import type {Page} from '@playwright/test';

async function openCalloutSettings(page: Page) {
    await initialize({page});
    await focusEditor(page);
    await insertCard(page, {cardName: 'callout'});
    await expect(page.locator('[data-kg-settings-panel]')).toBeVisible();
}

// grabs the panel by its tab bar, away from the tab buttons
async function getPanelGrabPoint(page: Page) {
    const box = (await page.locator('[data-kg-settings-panel]').boundingBox())!;
    return {box, point: {x: box.x + box.width - 20, y: box.y + 6}};
}

async function expectPanelMovedBy(page: Page, box: {x: number; y: number}, dx: number, dy: number) {
    const moved = (await page.locator('[data-kg-settings-panel]').boundingBox())!;
    expect(Math.round(moved.x)).toEqual(Math.round(box.x + dx));
    expect(Math.round(moved.y)).toEqual(Math.round(box.y + dy));
}

test.describe('Settings panel moving', async function () {
    test('can be moved with the mouse without dragging its card', async function ({page}) {
        await openCalloutSettings(page);

        const {box, point} = await getPanelGrabPoint(page);
        await dragMouse(page, {...point, width: 0, height: 0}, {x: point.x - 100, y: point.y + 50, width: 0, height: 0}, 'start', 'start', true, 0, 10);

        await expectPanelMovedBy(page, box, -100, 50);
        await expect(page.locator('[data-kg-card="callout"]')).toHaveAttribute('data-kg-card-editing', 'true');
        await expect(page.locator('#koenig-drag-drop-ghost-container')).toBeEmpty();
    });

    test('can be moved by touch', async function ({browser}) {
        const page = await browser.newPage({hasTouch: true});
        await openCalloutSettings(page);

        const {box, point} = await getPanelGrabPoint(page);
        await dragTouch(page, point, {x: point.x - 100, y: point.y + 50}, {steps: 10});

        await expectPanelMovedBy(page, box, -100, 50);
        await expect(page.locator('[data-kg-card="callout"]')).toHaveAttribute('data-kg-card-editing', 'true');

        await page.close();
    });

    test('a click on a control still works after a move', async function ({page}) {
        await openCalloutSettings(page);

        const {point} = await getPanelGrabPoint(page);
        await dragMouse(page, {...point, width: 0, height: 0}, {x: point.x - 100, y: point.y + 50, width: 0, height: 0}, 'start', 'start', true, 0, 10);

        await page.locator('[data-testid="emoji-toggle"]').click();
        await expect(page.getByRole('button', {name: '💡'})).toHaveCount(0);
    });

    for (const input of ['mouse', 'touch'] as const) {
        test(`a ${input} drag inside the colour picker changes the colour without moving the panel`, async function ({browser}) {
            const page = await browser.newPage({hasTouch: input === 'touch'});
            await initialize({page});
            await focusEditor(page);
            await page.keyboard.type('/header');
            await page.waitForSelector('[data-kg-card-menu-item="Header"][data-kg-cardmenu-selected="true"]');
            await page.keyboard.press('Enter');
            await page.click('[data-testid="header-button-toggle"]');
            await page.click('[data-testid="header-button-color"] [data-testid="color-selector-button"]');
            await page.click('[data-testid="color-picker-toggle"]');

            const panelBox = (await page.locator('[data-kg-settings-panel]').boundingBox())!;
            const colorInput = page.locator('[aria-label="Color value"]');
            const colorBefore = await colorInput.inputValue();

            const saturation = (await page.locator('.react-colorful__saturation').boundingBox())!;
            const from = {x: saturation.x + saturation.width * 0.2, y: saturation.y + saturation.height * 0.2};
            const to = {x: saturation.x + saturation.width * 0.8, y: saturation.y + saturation.height * 0.6};

            if (input === 'touch') {
                await dragTouch(page, from, to, {steps: 10});
            } else {
                await dragMouse(page, {...from, width: 0, height: 0}, {...to, width: 0, height: 0}, 'start', 'start', true, 0, 10);
            }

            await expectPanelMovedBy(page, panelBox, 0, 0);
            expect(await colorInput.inputValue()).not.toEqual(colorBefore);

            await page.close();
        });
    }
});
