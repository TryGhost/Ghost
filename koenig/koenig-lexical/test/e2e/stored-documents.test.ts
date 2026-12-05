import fs from 'fs';
import path from 'path';
import {expect, test} from '@playwright/test';
import {fileURLToPath} from 'url';
import {initialize} from '../utils/e2e';

// Documents as Lexical 0.13.1 stored them live with kg-lexical-html-renderer's
// tests, which check that they still render the same. Each `.saved.json` here
// is what Koenig on Lexical 0.13.1 saved after opening that document, card HTML
// rewritten by the card editors included. Opening a document must still save
// the same content. Never regenerate these files.
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const storedDir = path.join(__dirname, '../../../kg-lexical-html-renderer/test/fixtures/stored-documents');
const savedDir = path.join(__dirname, 'fixtures/stored-documents');
const documents = fs.readdirSync(savedDir).map(file => path.basename(file, '.saved.json'));

// The editor sets an element's text format and style from its first text node,
// so they aren't content. Admin's change detector ignores them for the same reason.
// Card editors save each block of their HTML with its text direction, which
// Koenig on 0.13.1 dropped when it rewrote a card's HTML on opening
// (`generateNestedEditorHtml`), so card HTML is compared without `dir`.
// Lexical 0.49 loads stored `text`, `heading` and `quote` nodes as its own
// classes instead of the replacements Koenig registers for them, so they save
// under their old types. Lexical 0.50 applies replacements on load again
// (facebook/lexical#9061); remove this then.
const LEXICAL_0_49_REPLACED_TYPES: Record<string, string> = {
    text: 'extended-text',
    heading: 'extended-heading',
    quote: 'extended-quote'
};

function withoutInferredFields(node: unknown): unknown {
    if (Array.isArray(node)) {
        return node.map(withoutInferredFields);
    }
    if (typeof node === 'string') {
        return node.replace(/ dir="(ltr|rtl)"/g, '');
    }
    if (node === null || typeof node !== 'object') {
        return node;
    }
    return Object.fromEntries(Object.entries(node)
        .filter(([key]) => key !== 'textFormat' && key !== 'textStyle')
        .map(([key, value]) => [key, key === 'type' && typeof value === 'string' ? LEXICAL_0_49_REPLACED_TYPES[value] ?? value : withoutInferredFields(value)]));
}

test.describe('Documents stored by Lexical 0.13.1', async () => {
    let page;

    test.beforeAll(async ({browser}) => {
        page = await browser.newPage();
    });

    test.afterAll(async () => {
        await page.close();
    });

    for (const name of documents) {
        test(`saves ${name} as Koenig on Lexical 0.13.1 did`, async function () {
            const stored = JSON.parse(fs.readFileSync(path.join(storedDir, `${name}.json`), 'utf8'));
            const saved = JSON.parse(fs.readFileSync(path.join(savedDir, `${name}.saved.json`), 'utf8'));

            await initialize({page, uri: `/#/?content=${encodeURIComponent(JSON.stringify(stored))}`});

            await expect.poll(async () => {
                const editorState = await page.evaluate(() => window.lexicalEditor.getEditorState().toJSON());
                return withoutInferredFields(editorState);
            }).toEqual(withoutInferredFields(saved));
        });
    }
});
