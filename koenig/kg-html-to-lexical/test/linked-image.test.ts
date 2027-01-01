import assert from 'node:assert/strict';
import { htmlToLexical } from '../src/index.js';

describe('Linked images', function () {
  const image = '<img src="https://example.com/i.png" alt="x">';

  it('keeps a linked image between paragraphs', function () {
    const { root } = htmlToLexical(
      `<p>Before</p><p><a href="https://example.com">${image}</a></p><p>After</p>`,
    );

    assert.deepEqual(
      root.children.map((node) => node.type),
      ['paragraph', 'image', 'paragraph'],
    );
    assert.partialDeepStrictEqual(root.children, [
      { type: 'paragraph', children: [{ text: 'Before' }] },
      { type: 'image', src: 'https://example.com/i.png', alt: 'x', href: 'https://example.com/' },
      { type: 'paragraph', children: [{ text: 'After' }] },
    ]);
  });

  it('ignores whitespace around the image', function () {
    const { root } = htmlToLexical(`<p><a href="/post">\n  ${image}\n</a></p>`);

    assert.equal(root.children.length, 1);
    assert.partialDeepStrictEqual(root.children, [{ type: 'image', href: '/post' }]);
  });

  it('leaves links containing text or multiple images intact', function () {
    const { root } = htmlToLexical(
      `<p><a href="/a">Caption ${image}</a></p><p><a href="/b">${image}${image}</a></p>`,
    );

    assert.partialDeepStrictEqual(root.children, [
      {
        children: [{ type: 'link', url: '/a', children: [{ text: 'Caption' }, { type: 'image' }] }],
      },
      { children: [{ type: 'link', url: '/b', children: [{ type: 'image' }, { type: 'image' }] }] },
    ]);
  });
});
