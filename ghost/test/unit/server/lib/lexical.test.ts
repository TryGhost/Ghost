import assert from 'node:assert/strict';
import sinon from 'sinon';
import jsdom from 'jsdom';
// @ts-expect-error This module lacks type definitions.
import lexicalLib from '../../../../core/server/lib/lexical';

const labs = require('../../../../core/shared/labs');

// Sites run either copy of Koenig while the Lexical upgrade rolls out
describe.each([
  { koenig: 'on the current Lexical', upgraded: true },
  { koenig: 'on Lexical 0.13', upgraded: false },
])('lib/lexical with Koenig $koenig', function ({ upgraded }) {
  beforeEach(function () {
    const isSet = labs.isSet;
    sinon
      .stub(labs, 'isSet')
      .callsFake((flag: unknown) => (flag === 'lexicalUpgrade' ? upgraded : isSet(flag as string)));
  });

  afterEach(function () {
    sinon.restore();
  });

  describe('render()', { timeout: 5000 }, function () {
    it('renders', async function () {
      const lexical = `{"root":{"children":[{"children":[{"detail":0,"format":0,"mode":"normal","style":"","text":"Lexical is ","type":"text","version":1},{"detail":0,"format":3,"mode":"normal","style":"","text":"rendering.","type":"text","version":1}],"direction":"ltr","format":"","indent":0,"type":"paragraph","version":1}],"direction":"ltr","format":"","indent":0,"type":"root","version":1}}`;

      const renderedHtml = await lexicalLib.render(lexical);
      assert.equal(renderedHtml, '<p>Lexical is <strong><em>rendering.</em></strong></p>');
    });

    it('renders all default cards', async function () {
      const lexicalState = JSON.stringify({
        root: {
          children: [
            {
              type: 'image',
              cardWidth: 'wide',
              src: '/content/images/2018/04/NatGeo06.jpg',
              width: 4000,
              height: 2000,
              caption: 'Birdies',
            },
            {
              type: 'audio',
              src: '/content/media/2018/04/testing.mp3',
              title: 'Test audio file',
              duration: '00:01:30',
              mimeType: 'audio/mp3',
              thumbnailSrc: '/content/media/2018/04/testing_thumb.jpg',
            },
          ],
          direction: null,
          format: '',
          indent: 0,
          type: 'root',
          version: 1,
        },
      });

      const rendered = await lexicalLib.render(lexicalState);

      assert(
        rendered.includes(
          '<figure class="kg-card kg-image-card kg-width-wide kg-card-hascaption">',
        ),
      );
      assert(rendered.includes('<div class="kg-card kg-audio-card">'));
    });

    it(`calls custom renderers passed via options`, async function () {
      const { JSDOM } = jsdom;
      const dom = new JSDOM();
      const document = dom.window.document;

      const nodeRenderers = {
        image: () => {
          const element = document.createElement('div');
          element.innerHTML = '<span>CUSTOM</span>';
          return { element, type: 'inner' };
        },
      };

      const lexicalState = JSON.stringify({
        root: {
          children: [
            {
              type: 'image',
              cardWidth: 'wide',
              src: '/content/images/2018/04/NatGeo06.jpg',
              width: 4000,
              height: 2000,
              caption: 'Birdies',
            },
          ],
          direction: null,
          format: '',
          indent: 0,
          type: 'root',
          version: 1,
        },
      });

      const rendered = await lexicalLib.render(lexicalState, { nodeRenderers });

      assert(rendered.includes('<span>CUSTOM</span>'));
    });
  });

  describe('validate()', function () {
    it('returns true for well-formed lexical', async function () {
      const lexical = `{"root":{"children":[{"children":[{"detail":0,"format":0,"mode":"normal","style":"","text":"Lexical is valid.","type":"text","version":1}],"direction":"ltr","format":"","indent":0,"type":"paragraph","version":1}],"direction":"ltr","format":"","indent":0,"type":"root","version":1}}`;

      assert.equal(await lexicalLib.validate(lexical), true);
    });

    it('returns false for malformed lexical', async function () {
      const lexical = JSON.stringify({
        root: {
          children: [
            {
              type: 'unknown-node',
              version: 1,
            },
          ],
          direction: null,
          format: '',
          indent: 0,
          type: 'root',
          version: 1,
        },
      });

      assert.equal(await lexicalLib.validate(lexical), false);
    });
  });
});
