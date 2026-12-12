import path from 'path';
import {assertHTML, createDataTransfer, focusEditor, html, initialize} from '../../utils/e2e';
import {expect, test} from '@playwright/test';
import {fileURLToPath} from 'url';
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

test.describe('Drag Drop Paste Plugin', async function () {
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

    // Playwright's mouse drives a real drag here, so the browser's own drag and
    // drop handling runs, as it does for text dragged from another app
    test('inserts plain text dropped from outside the editor at the caret', async function () {
        await focusEditor(page);
        await page.keyboard.type('Hello world');

        await page.evaluate(() => {
            const source = document.createElement('div');
            source.id = 'external-drag-source';
            source.textContent = 'DRAG ME';
            source.draggable = true;
            source.style.cssText = 'position:fixed;top:4px;left:4px;z-index:99999;padding:8px;background:white;';
            source.addEventListener('dragstart', (event) => {
                event.dataTransfer.setData('text/plain', ' and more');
            });
            document.body.appendChild(source);
        });

        const source = await page.locator('#external-drag-source').boundingBox();
        const target = await page.locator('[data-lexical-editor]').first().boundingBox();
        await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2);
        await page.mouse.down();
        await page.mouse.move(source.x + 40, source.y + 40, {steps: 5});
        await page.mouse.move(target.x + target.width / 2, target.y + 20, {steps: 15});
        await page.mouse.up();

        await assertHTML(page, html`
            <p><span data-lexical-text="true">Hello world and more</span></p>
        `);
    });

    test('can drag and drop an image on the editor', async function () {
        await focusEditor(page);

        const filePath = path.relative(process.cwd(), __dirname + '/../fixtures/large-image.png');
        const dataTransfer = await createDataTransfer(page, [{filePath, fileName: 'large-image.png', fileType: 'image/png'}]);

        await page.locator('.kg-prose').dispatchEvent('dragenter', {dataTransfer});
        await page.locator('.kg-prose').dispatchEvent('drop', {dataTransfer});

        // wait for card visibility
        await expect(await page.getByTestId('image-card-populated')).toBeVisible();

        await assertHTML(page, html`
            <div data-lexical-decorator="true" contenteditable="false">
                <div data-kg-card-editing="false" data-kg-card-selected="true" data-kg-card="image">
                    <figure data-kg-card-width="regular">
                        <div>
                            <img alt="" src="blob:..." />
                        </div>

                        <figcaption>
                            <input placeholder="Type caption for image (optional)" value="" />
                            <button name="alt-toggle-button" type="button">Alt</button>
                        </figcaption>
                    </figure>
                </div>
            </div>
            <p><br /></p>
        `, {ignoreCardToolbarContents: true, ignoreCardContents: true});
    });

    test('can drag and drop multiple images on the editor', async function () {
        await focusEditor(page);
        const filePath = path.relative(process.cwd(), __dirname + '/../fixtures/large-image.png');
        const filePath2 = path.relative(process.cwd(), __dirname + '/../fixtures/large-image.jpeg');
        const dataTransfer = await createDataTransfer(page, [
            {filePath, fileName: 'large-image.png', fileType: 'image/png'},
            {filePath: filePath2, fileName: 'large-image.jpeg', fileType: 'image/jpeg'}
        ]);

        await page.locator('.kg-prose').dispatchEvent('dragenter', {dataTransfer});
        await page.locator('.kg-prose').dispatchEvent('drop', {dataTransfer});

        // wait for card visibility
        await expect(await page.getByTestId('image-card-populated')).toHaveCount(2);

        await assertHTML(page, html`
            <div data-lexical-decorator="true" contenteditable="false">
                <div data-kg-card-editing="false" data-kg-card-selected="false" data-kg-card="image">
                </div>
            </div>
            <div data-lexical-decorator="true" contenteditable="false">
                <div data-kg-card-editing="false" data-kg-card-selected="true" data-kg-card="image">
                </div>
            </div>
            <p><br /></p>
        `, {ignoreCardToolbarContents: true, ignoreCardContents: true});
    });

    test('can drag and drop an audio file on the editor', async function () {
        await focusEditor(page);

        const filePath = path.relative(process.cwd(), __dirname + '/../fixtures/audio-sample.mp3');
        const dataTransfer = await createDataTransfer(page, [{filePath, fileName: 'audio-sample.mp3', fileType: 'audio/mp3'}]);

        await page.locator('.kg-prose').dispatchEvent('dragenter', {dataTransfer});
        await page.locator('.kg-prose').dispatchEvent('drop', {dataTransfer});

        await assertHTML(page, html`
            <div data-lexical-decorator="true" contenteditable="false">
                <div data-kg-card-editing="false" data-kg-card-selected="true" data-kg-card="audio">

                </div>
            </div>
            <p><br /></p>
        `, {ignoreCardContents: true});
    });

    test('can drag and drop multiple audio files on the editor', async function () {
        await focusEditor(page);
        const filePath = path.relative(process.cwd(), __dirname + '/../fixtures/audio-sample.mp3');
        const filePath2 = path.relative(process.cwd(), __dirname + '/../fixtures/audio-sample.mp3');

        const dataTransfer = await createDataTransfer(page, [
            {filePath, fileName: 'audio-sample-1.mp3', fileType: 'audio/mp3'},
            {filePath: filePath2, fileName: 'audio-sample-2.mp3', fileType: 'audio/mp3'}
        ]);

        await page.locator('.kg-prose').dispatchEvent('dragenter', {dataTransfer});
        await page.locator('.kg-prose').dispatchEvent('drop', {dataTransfer});

        await expect(await page.locator('input[value="Audio sample 1"]')).toBeVisible();
        await expect(await page.locator('input[value="Audio sample 2"]')).toBeVisible();

        await assertHTML(page, html`
            <div data-lexical-decorator="true" contenteditable="false">
                <div data-kg-card-editing="false" data-kg-card-selected="false" data-kg-card="audio">
                </div>
            </div>
            <div data-lexical-decorator="true" contenteditable="false">
                <div data-kg-card-editing="false" data-kg-card-selected="true" data-kg-card="audio">

                </div>
            </div>
            <p><br /></p>
        `, {ignoreCardContents: true, ignoreInnerSVG: false});
    });
});
