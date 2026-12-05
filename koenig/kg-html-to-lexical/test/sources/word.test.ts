import assert from 'assert/strict';
import * as converter from '../../src/index.js';

const options = {
  editorConfig: {
    onError(e: Error) {
      throw e;
    },
  },
};

// Lexical's text format bits
const BOLD = 1;
const ITALIC = 2;
const STRIKETHROUGH = 4;
const UNDERLINE = 8;
const SUBSCRIPT = 32;
const SUPERSCRIPT = 64;
const HIGHLIGHT = 128;

type SerializedNode = {
  type: string;
  text?: string;
  format?: number | string;
  tag?: string;
  children?: SerializedNode[];
};

// Word for the web wraps each run of text in a span that carries its formats,
// in its style and partly as classes, around an inner span with none
function wordRun(text: string, { classes = '', style = '' } = {}) {
  return `<span data-contrast="auto" lang="EN-US" class="TextRun ${classes} SCXW234373682 BCX0" style="margin: 0px; padding: 0px; ${style}"><span class="NormalTextRun SCXW234373682 BCX0" style="margin: 0px; padding: 0px;">${text}</span></span>`;
}

function wordParagraph(...runs: string[]) {
  return `<div class="OutlineElement Ltr SCXW234373682 BCX0"><p class="Paragraph SCXW234373682 BCX0" paraid="1" paraeid="{1}" style="margin: 0px;">${runs.join('')}</p></div>`;
}

function convert(html: string): SerializedNode[] {
  return converter.htmlToLexical(html, options).root.children as SerializedNode[];
}

function textRuns(node: SerializedNode): Array<[string, number]> {
  return (node.children ?? []).map((child) => [child.text ?? '', Number(child.format)]);
}

describe('HTMLtoLexical: Word', function () {
  it('reads formats from the span around each run', function () {
    const [paragraph] = convert(
      wordParagraph(
        wordRun('plain', { style: 'font-weight: normal;' }),
        wordRun('bold', { classes: 'MacChromeBold', style: 'font-weight: bold;' }),
        wordRun('italic', { style: 'font-style: italic; font-weight: normal;' }),
        wordRun('underlined', { classes: 'Underlined', style: 'text-decoration: underline;' }),
        wordRun('struck', { classes: 'Strikethrough', style: 'text-decoration: line-through;' }),
        wordRun('highlighted', {
          classes: 'Highlight',
          style: 'background-color: rgb(255, 255, 0);',
        }),
        wordRun('all', {
          classes: 'Underlined MacChromeBold Highlight',
          style: 'font-style: italic; text-decoration: underline; font-weight: bold;',
        }),
      ),
    );

    assert.equal(paragraph.type, 'paragraph');
    assert.deepEqual(textRuns(paragraph), [
      ['plain', 0],
      ['bold', BOLD],
      ['italic', ITALIC],
      ['underlined', UNDERLINE],
      ['struck', STRIKETHROUGH],
      ['highlighted', HIGHLIGHT],
      ['all', BOLD | ITALIC | UNDERLINE | HIGHLIGHT],
    ]);
  });

  it('reads the Strikethrough class without a text decoration', function () {
    const [paragraph] = convert(wordParagraph(wordRun('struck', { classes: 'Strikethrough' })));

    assert.deepEqual(textRuns(paragraph), [['struck', STRIKETHROUGH]]);
  });

  it('reads subscript and superscript from the inner span', function () {
    const [paragraph] = convert(
      wordParagraph(
        '<span class="TextRun SCXW234373682 BCX0"><span class="NormalTextRun Subscript SCXW234373682 BCX0" style="vertical-align: sub;">sub</span><span class="NormalTextRun Superscript SCXW234373682 BCX0" style="vertical-align: super;">super</span></span>',
      ),
    );

    assert.deepEqual(textRuns(paragraph), [
      ['sub', SUBSCRIPT],
      ['super', SUPERSCRIPT],
    ]);
  });

  it('converts paragraphs with a heading role into headings', function () {
    const nodes = convert(
      '<p role="heading" aria-level="2"><span>Heading two</span></p><p role="heading" aria-level="9">Not a heading</p><p role="heading">No level</p>',
    );

    assert.deepEqual(
      nodes.map((node) => [node.type, node.tag]),
      [
        ['extended-heading', 'h2'],
        ['paragraph', undefined],
        ['paragraph', undefined],
      ],
    );
  });
});

describe('HTMLtoLexical: span formats', function () {
  it("reads Google Docs formats from a span's style", function () {
    const [paragraph] = convert(
      '<b style="font-weight: normal" id="docs-internal-guid-1"><p dir="ltr"><span style="font-weight: 700;">bold</span><span style="text-decoration: line-through;">struck</span><span style="vertical-align: super;">super</span><span style="vertical-align: sub;">sub</span></p></b>',
    );

    assert.deepEqual(textRuns(paragraph), [
      ['bold', BOLD],
      ['struck', STRIKETHROUGH],
      ['super', SUPERSCRIPT],
      ['sub', SUBSCRIPT],
    ]);
  });

  it('keeps formats from elements around a span', function () {
    const [paragraph] = convert(
      '<p><strong><span>bold</span></strong><em><span style="text-decoration: underline;">both</span></em></p>',
    );

    assert.deepEqual(textRuns(paragraph), [
      ['bold', BOLD],
      ['both', ITALIC | UNDERLINE],
    ]);
  });

  it('combines the formats of nested spans', function () {
    const [paragraph] = convert(
      '<p><span style="font-style: italic;"><span class="Strikethrough"><span style="font-weight: bold;">all</span></span></span></p>',
    );

    assert.deepEqual(textRuns(paragraph), [['all', BOLD | ITALIC | STRIKETHROUGH]]);
  });

  it("keeps a span's formats to the text inside it", function () {
    const [paragraph] = convert(
      '<p><span style="font-weight: bold;"><span>bold</span></span><span><span>plain</span></span></p>',
    );

    assert.deepEqual(textRuns(paragraph), [
      ['bold', BOLD],
      ['plain', 0],
    ]);
  });

  it('converts a Google Docs title into a heading', function () {
    const nodes = convert(
      '<b style="font-weight: normal" id="docs-internal-guid-1"><p dir="ltr"><span style="font-size: 26pt;">The title</span></p></b>',
    );

    assert.equal(nodes[0].type, 'extended-heading');
    assert.equal(nodes[0].tag, 'h1');
  });
});
