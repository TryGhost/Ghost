import assert from 'node:assert/strict';
import sinon from 'sinon';

const labs = require('../../../../core/shared/labs');
const lexicalLib = require('../../../../core/server/lib/lexical');

const legacyNodes = require('@tryghost/kg-lexical-legacy').DEFAULT_NODES;
const currentNodes = require('@tryghost/kg-default-nodes').DEFAULT_NODES;

const paragraph = JSON.stringify({
  root: {
    children: [
      {
        children: [
          {
            detail: 0,
            format: 1,
            mode: 'normal',
            style: '',
            text: 'Hello',
            type: 'text',
            version: 1,
          },
        ],
        direction: 'ltr',
        format: '',
        indent: 0,
        type: 'paragraph',
        version: 1,
      },
    ],
    direction: 'ltr',
    format: '',
    indent: 0,
    type: 'root',
    version: 1,
  },
});

describe('lib/lexical Lexical versions', function () {
  let upgraded: boolean;

  beforeEach(function () {
    upgraded = false;
    sinon
      .stub(labs, 'isSet')
      .callsFake((...args: unknown[]) => args[0] === 'lexicalUpgrade' && upgraded);
  });

  afterEach(function () {
    sinon.restore();
  });

  it('uses Koenig on Lexical 0.13.1 while lexicalUpgrade is off', async function () {
    assert.equal(lexicalLib.nodes, legacyNodes);
    assert.equal(await lexicalLib.render(paragraph), '<p><strong>Hello</strong></p>');
  });

  it('uses the workspace Koenig while lexicalUpgrade is on', async function () {
    upgraded = true;
    assert.equal(lexicalLib.nodes, currentNodes);
    assert.equal(await lexicalLib.render(paragraph), '<p><strong>Hello</strong></p>');
  });

  it('converts HTML with the selected copy', function () {
    // Lexical 0.54 stamps textFormat on paragraphs, so this also catches the legacy copy drifting onto it
    const firstBlock = () => lexicalLib.htmlToLexicalConverter('<p>Hi</p>').root.children[0];
    assert.equal('textFormat' in firstBlock(), false);
    upgraded = true;
    assert.equal('textFormat' in firstBlock(), true);
  });
});
