import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {JSDOM} from 'jsdom';
import {createHeadlessEditor} from '@lexical/headless';
import {ListItemNode, ListNode} from '@lexical/list';
import {HeadingNode, QuoteNode} from '@lexical/rich-text';
import {LinkNode} from '@lexical/link';
import {DEFAULT_NODES} from '@tryghost/kg-default-nodes';
import {LexicalHTMLRenderer as Renderer} from '../src/index.js';

// Documents as Lexical 0.13.1 stored them, with the HTML that kg-lexical-html-renderer
// rendered from them on Lexical 0.13.1. Every later Lexical version must load these
// documents and render the same HTML, both as stored and after saving them again.
// Never regenerate the fixtures: they record what Ghost stored and readers saw
// before the upgrade.
const fixturesDir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/stored-documents');
const documents = fs.readdirSync(fixturesDir)
    .filter(file => file.endsWith('.json') && !file.endsWith('.resaved.json') && file !== 'render-options.json')
    .map(file => path.basename(file, '.json'));
const renderOptions = JSON.parse(fs.readFileSync(path.join(fixturesDir, 'render-options.json'), 'utf8'));
const targets = ['html', 'email'] as const;
const dom = new JSDOM();

function readFixture(file: string) {
    return fs.readFileSync(path.join(fixturesDir, file), 'utf8');
}

async function render(document: string, target: typeof targets[number]) {
    const renderer = new Renderer({
        dom,
        nodes: DEFAULT_NODES,
        onError(error: Error) {
            throw error;
        }
    });
    const html = await renderer.render(document, {...renderOptions, target, canTransformImage: () => true});
    return `${html}\n`;
}

// Loads and saves a document as an editor with Koenig's nodes does
function resave(document: string) {
    const editor = createHeadlessEditor({
        nodes: [HeadingNode, ListNode, ListItemNode, QuoteNode, LinkNode, ...DEFAULT_NODES],
        onError(error: Error) {
            throw error;
        }
    });
    return JSON.stringify(editor.parseEditorState(document).toJSON());
}

// Later Lexical versions may save keys that 0.13.1 didn't, with their default values
const defaults: Record<string, unknown> = {textFormat: 0, textStyle: ''};

function normalise(node: unknown): unknown {
    if (Array.isArray(node)) {
        return node.map(normalise);
    }
    if (node === null || typeof node !== 'object') {
        return node;
    }
    return Object.fromEntries(Object.entries(node)
        .filter(([key, value]) => defaults[key] !== value)
        .map(([key, value]) => [key, normalise(value)]));
}

function goldenHtmlFile(name: string, target: typeof targets[number]) {
    return target === 'html' ? `${name}.html` : `${name}.${target}.html`;
}

describe('Documents stored by Lexical 0.13.1', function () {
    it('has documents to check', function () {
        expect(documents.length).toBeGreaterThan(0);
    });

    for (const name of documents) {
        describe(name, function () {
            for (const target of targets) {
                it(`renders the same ${target}`, async function () {
                    const stored = readFixture(`${name}.json`);
                    expect(await render(stored, target)).toBe(readFixture(goldenHtmlFile(name, target)));
                });

                it(`renders the same ${target} once saved again`, async function () {
                    const stored = readFixture(`${name}.json`);
                    expect(await render(resave(stored), target)).toBe(readFixture(goldenHtmlFile(name, target)));
                });
            }

            // Documents from Koenig versions before 0.13.1 have a copy of what 0.13.1
            // saved them as
            it('saves again as Lexical 0.13.1 did', function () {
                const stored = readFixture(`${name}.json`);
                const resavedBy0131 = fs.existsSync(path.join(fixturesDir, `${name}.resaved.json`)) ? readFixture(`${name}.resaved.json`) : stored;
                expect(normalise(JSON.parse(resave(stored)))).toEqual(normalise(JSON.parse(resavedBy0131)));
            });
        });
    }
});
