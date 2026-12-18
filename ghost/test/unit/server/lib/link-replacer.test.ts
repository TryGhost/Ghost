import assert from 'node:assert/strict';
import * as linkReplacer from '../../../../core/server/lib/link-replacer';

describe('LinkReplacementService', function () {
  describe('replace', function () {
    it('Can replace to URL', async function () {
      const html = '<a href="http://localhost:2368/dir/path">link</a>';
      const expected = '<a href="https://google.com/test-dir?test-query">link</a>';

      const replaced = await linkReplacer.replace(
        html,
        () => new URL('https://google.com/test-dir?test-query'),
      );
      assert.equal(replaced, expected);
    });

    it('Can replace relative URLs', async function () {
      const html = '<a href="dir/path">link</a>';
      const expected = '<a href="https://google.com/test-dir/dir/path">link</a>';

      const replaced = await linkReplacer.replace(html, (u) => u, {
        base: 'https://google.com/test-dir/',
      });
      assert.equal(replaced, expected);
    });

    it('Can replace relative URLs relative to root domain', async function () {
      const html = '<a href="/dir/path">link</a>';
      const expected = '<a href="https://google.com/dir/path">link</a>';

      const replaced = await linkReplacer.replace(html, (u) => u, {
        base: 'https://google.com/test-dir/',
      });
      assert.equal(replaced, expected);
    });

    it('Can replace fragments relative to base', async function () {
      const html = '<a href="#support">link</a>';
      const expected = '<a href="https://google.com/test-dir/#support">link</a>';

      const replaced = await linkReplacer.replace(html, (u) => u, {
        base: 'https://google.com/test-dir/',
      });
      assert.equal(replaced, expected);
    });

    it("Doesn't break weird &map", async function () {
      // Refs https://github.com/TryGhost/Team/issues/2666: somehow this gets replaced with https://example.com/test.jpg?test=true↦id=de76 if decoding entities is enabled
      const html = '<img src="https://example.com/test.jpg?test=true&map_id=test">';
      const expected = '<img src="https://example.com/test.jpg?test=true&map_id=test">';

      const replaced = await linkReplacer.replace(
        html,
        () => new URL('https://google.com/test-dir?test-query'),
      );
      assert.equal(replaced, expected);
    });

    it('Does not escape HTML characters', async function () {
      const html = 'This is a test & this \'should\' not "be" escaped';
      const replaced = await linkReplacer.replace(
        html,
        () => new URL('https://google.com/test-dir?test-query'),
      );
      assert.equal(replaced, html);
    });

    it("Does escape HTML characters within a link's href", async function () {
      const html =
        '<a href="https://www.google.com/maps/d/u/0/viewer?mid&#x3D;1kQUV2O5QQOigaxJUorLUC9LBP4Ibppg&amp;ll&#x3D;37.87151888616819%2C-122.27759691003418&amp;z&#x3D;13">link</a>';
      const expected =
        '<a href="https://www.google.com/maps/d/u/0/viewer?mid=1kQUV2O5QQOigaxJUorLUC9LBP4Ibppg&ll=37.87151888616819%2C-122.27759691003418&z=13">link</a>';
      const replaced = await linkReplacer.replace(html, (url) => new URL(url));
      assert.equal(replaced, expected);
    });

    it('Can replace to string', async function () {
      const html = '<a href="http://localhost:2368/dir/path">link</a>';
      const expected = '<a href="#valid-string">link</a>';

      const replaced = await linkReplacer.replace(html, () => '#valid-string');
      assert.equal(replaced, expected);
    });

    it('Preserves surrounding HTML when links grow and shrink around an invalid URL', async function () {
      const html =
        'Before <a href="https://a.test/">one</a> 🐈 <a href="invalid">two</a><a href="https://b.test/long">three</a> after';
      const replaced = await linkReplacer.replace(html, (url) =>
        url.hostname === 'a.test' ? 'https://a.test/longer' : '#end',
      );

      assert.equal(
        replaced,
        'Before <a href="https://a.test/longer">one</a> 🐈 <a href="invalid">two</a><a href="#end">three</a> after',
      );
    });

    it('Ignores invalid links', async function () {
      const html = '<a href="invalid">link</a>';
      const expected = '<a href="invalid">link</a>';

      const replaced = await linkReplacer.replace(html, () => 'valid');
      assert.equal(replaced, expected);
    });

    it('Returns the original HTML when replacing a link fails', async function () {
      const html =
        '<a href="http://localhost:2368/first">link</a><a href="http://localhost:2368/second">link</a>';

      const replaced = await linkReplacer.replace(html, (url) => {
        if (url.pathname === '/second') {
          throw new Error('test');
        }
        return 'valid';
      });
      assert.equal(replaced, html);
    });

    it("Doesn't replace single-quote attributes with double-quote", async function () {
      const html = '<div data-graph-name=\'The "all-in" cost of a grant\'>Test</div>';
      const expected = '<div data-graph-name=\'The "all-in" cost of a grant\'>Test</div>';

      const replaced = await linkReplacer.replace(
        html,
        () => new URL('https://google.com/test-dir?test-query'),
      );
      assert.equal(replaced, expected);
    });
  });
});
