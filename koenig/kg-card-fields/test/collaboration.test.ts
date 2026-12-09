import assert from 'assert/strict';
import fs from 'fs';
import path from 'path';
import { JSDOM } from 'jsdom';
import * as Y from 'yjs';
import { Doc, XmlText, applyUpdate, encodeStateAsUpdate } from 'yjs';
import { COLLABORATION_FORMAT, readDocument, seedDocument, withDom } from '../src/index.js';
import type { SerializedEditorState } from 'lexical';

const { window } = new JSDOM();

// Documents as Lexical 0.13.1 stored them, and what the browser editor saves
// after opening each. The second set is the editor's own acceptance fixture
// (koenig-lexical/test/e2e/stored-documents.test.ts), which passes with card
// fields in slots.
const storedDir = path.join(
  __dirname,
  '../../kg-lexical-html-renderer/test/fixtures/stored-documents',
);
const savedDir = path.join(__dirname, '../../koenig-lexical/test/e2e/fixtures/stored-documents');
const documents = fs.readdirSync(savedDir).map((file) => path.basename(file, '.saved.json'));
const readJson = (file: string) => JSON.parse(fs.readFileSync(file, 'utf8'));

// The same allowance the editor's test makes: an element's text format and
// style are inferred from its first text node, and Koenig on 0.13.1 dropped
// the text direction from card HTML.
//
// One more for the server: a header or signup card with an accent-coloured
// background or button takes the site's accent colour when a browser shows
// it. The fixture has the colour of the editor's demo site; the server has no
// site to show the card on and leaves the stored colour.
const INFERRED_FIELDS = ['textFormat', 'textStyle', 'accentColor'];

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
  return Object.fromEntries(
    Object.entries(node)
      .filter(([key]) => !INFERRED_FIELDS.includes(key))
      .map(([key, value]) => [key, withoutInferredFields(value)]),
  );
}

function seed(lexical: SerializedEditorState | string): Doc {
  const doc = new Doc();
  withDom(window, () => seedDocument(doc, lexical));
  return doc;
}

const read = (doc: Doc) => withDom(window, () => readDocument(doc, Y));

const paragraph = (text: string) => ({
  children: [
    { detail: 0, format: 0, mode: 'normal', style: '', text, type: 'extended-text', version: 1 },
  ],
  direction: null,
  format: '',
  indent: 0,
  type: 'paragraph',
  version: 1,
});

const documentOf = (...children: unknown[]) =>
  ({
    root: { children, direction: null, format: '', indent: 0, type: 'root', version: 1 },
  }) as unknown as SerializedEditorState;

describe('Shared documents on the server', function () {
  describe('stored documents', function () {
    for (const name of documents) {
      it(`${name}: seeds and reads back as the browser editor saves it`, function () {
        const stored = readJson(path.join(storedDir, `${name}.json`));
        const saved = readJson(path.join(savedDir, `${name}.saved.json`));

        const first = read(seed(stored));
        assert.deepEqual(withoutInferredFields(first), withoutInferredFields(saved));

        // what the server saved is stable: seeding it again changes nothing
        assert.deepEqual(read(seed(first)), first);
      });
    }
  });

  it('saves cards in the flat stored format, with each field as HTML', function () {
    const callout = {
      type: 'callout',
      version: 1,
      calloutText: '<p><span style="white-space: pre-wrap;">Hello</span></p>',
      calloutEmoji: '💡',
      backgroundColor: 'blue',
    };
    const [saved] = read(seed(documentOf(callout))).root.children as unknown as Array<
      Record<string, unknown>
    >;
    assert.equal(saved.type, 'callout');
    assert.match(saved.calloutText as string, /^<p[^>]*><span[^>]*>Hello<\/span><\/p>$/);
    assert.equal('$slots' in JSON.parse(JSON.stringify(saved)), false);
  });

  it('keeps a card field in the shared document, not as HTML on the card', function () {
    const doc = seed(
      documentOf({
        type: 'callout',
        version: 1,
        calloutText: '<p><span style="white-space: pre-wrap;">Hello</span></p>',
      }),
    );
    const card = String(doc.get('root', XmlText).toJSON());
    assert.match(card, /__calloutText=""/, 'the callout still carries its HTML');
    assert.ok(Buffer.from(encodeStateAsUpdate(doc)).includes('Hello'));
  });

  it('gives a card without content for a field the field its definition starts with', function () {
    const [email] = read(seed(documentOf({ type: 'email', version: 1, html: '' }))).root
      .children as unknown as Array<Record<string, string>>;
    assert.match(email.html, /Hey .*first_name/);
  });

  it('gives a post stored with no content a paragraph', function () {
    const saved = read(seed(documentOf()));
    assert.equal(saved.root.children.length, 1);
    assert.equal(saved.root.children[0].type, 'paragraph');
  });

  it('accepts the post as a string, as the database holds it', function () {
    const saved = read(seed(JSON.stringify(documentOf(paragraph('One')))));
    assert.deepEqual(
      withoutInferredFields(saved.root.children),
      documentOf(paragraph('One')).root.children,
    );
  });

  it('refuses to seed a document that has content, which would double it', function () {
    const doc = seed(documentOf(paragraph('One')));
    assert.throws(
      () => withDom(window, () => seedDocument(doc, documentOf(paragraph('Two')))),
      /empty document/,
    );
    assert.equal(read(doc).root.children.length, 1);
  });

  it('reads edits another copy of the document made, and leaves the document alone', function () {
    const doc = seed(documentOf(paragraph('One')));

    // a second person, with a copy of their own, types at the start of the paragraph
    const theirs = new Doc();
    applyUpdate(theirs, encodeStateAsUpdate(doc));
    const theirParagraph = theirs.get('root', XmlText).toDelta()[0].insert as XmlText;
    const theirText = theirParagraph
      .toDelta()
      .find((part: { insert: unknown }) => typeof part.insert === 'string');
    assert.equal(theirText.insert, 'One');
    theirParagraph.insert(1, 'Zero ');
    applyUpdate(doc, encodeStateAsUpdate(theirs));

    const before = encodeStateAsUpdate(doc);
    const saved = read(doc) as unknown as {
      root: { children: [{ children: [{ text: string }] }] };
    };
    assert.equal(saved.root.children[0].children[0].text, 'Zero One');
    assert.deepEqual(encodeStateAsUpdate(doc), before);
  });

  it('leaves no DOM globals behind', function () {
    read(seed(documentOf(paragraph('One'))));
    assert.equal('document' in globalThis, false);
    assert.equal('DOMParser' in globalThis, false);
  });

  it('names the Lexical version its document format depends on', function () {
    const { version } = readJson(path.join(__dirname, '../node_modules/lexical/package.json'));
    assert.equal(COLLABORATION_FORMAT.split('-')[1], version);
  });
});
