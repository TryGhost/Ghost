import * as Y from 'yjs';
import fs from 'fs';
import path from 'path';
import {JSDOM} from 'jsdom';
import {expect, test} from '@playwright/test';
import {fileURLToPath} from 'url';
import {initialize} from '../utils/e2e';
import {readDocument, seedDocument, withDom} from '@tryghost/kg-card-fields';

// When people edit a post together the server loads and saves it, with no
// browser (see collaboration.ts in @tryghost/kg-card-fields). What the server
// saves for a stored post has to be what this editor saves for it with card
// fields in slots, or opening a post with others would rewrite it. Each
// stored document goes through both here, in one test.
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const storedDir = path.join(__dirname, '../../../kg-lexical-html-renderer/test/fixtures/stored-documents');
const documents = fs.readdirSync(path.join(__dirname, 'fixtures/stored-documents')).map(file => path.basename(file, '.saved.json'));

const {window: serverWindow} = new JSDOM();

function savedByServer(stored: unknown) {
    return withDom(serverWindow, () => {
        const doc = new Y.Doc();
        seedDocument(doc, JSON.stringify(stored));
        return readDocument(doc, Y);
    });
}

// The one thing the browser does to these documents that a server can't: a
// header or signup card that uses the accent colour takes the colour of the
// site it is shown on. It is left out of the comparison, and nothing else is.
const BROWSER_ONLY = ['accentColor'];

function withoutBrowserOnlyFields(node: unknown): unknown {
    if (Array.isArray(node)) {
        return node.map(withoutBrowserOnlyFields);
    }
    if (node === null || typeof node !== 'object') {
        return node;
    }
    return Object.fromEntries(Object.entries(node)
        .filter(([key]) => !BROWSER_ONLY.includes(key))
        .map(([key, value]) => [key, withoutBrowserOnlyFields(value)]));
}

test.describe('Stored documents, saved by the server and by the editor', async () => {
    let page;

    test.beforeAll(async ({browser}) => {
        page = await browser.newPage();
    });

    test.afterAll(async () => {
        await page.close();
    });

    for (const name of documents) {
        test(`${name} is saved the same by both`, async function () {
            const stored = JSON.parse(fs.readFileSync(path.join(storedDir, `${name}.json`), 'utf8'));
            const server = savedByServer(stored);

            await page.goto('about:blank');
            await initialize({page, uri: `/#/?cardFields=slots&content=${encodeURIComponent(JSON.stringify(stored))}`});

            await expect.poll(async () => {
                const editorState = await page.evaluate(() => JSON.parse(JSON.stringify(window.lexicalEditor.getEditorState().toJSON())));
                return withoutBrowserOnlyFields(editorState);
            }).toEqual(withoutBrowserOnlyFields(server));
        });
    }
});
