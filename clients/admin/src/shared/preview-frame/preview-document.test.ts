import {
  PREVIEW_MESSAGE_KEY,
  getPreviewableUrl,
  preparePreviewDocument,
  readPreviewMessage,
} from './preview-document';

const SITE_URL = 'https://example.com/';
const ADMIN_ORIGIN = 'https://example.com';

function parse(html: string) {
  return new DOMParser().parseFromString(html, 'text/html');
}

describe('preparePreviewDocument', () => {
  it("resolves the page's relative links and assets against its own address", () => {
    const doc = parse(
      preparePreviewDocument('<html><head><title>Home</title></head><body></body></html>', {
        pageUrl: 'https://example.com/about/',
        adminOrigin: ADMIN_ORIGIN,
      }),
    );

    expect(doc.querySelector('base')?.getAttribute('href')).toBe('https://example.com/about/');
  });

  it("resolves the page's own base against its address, and moves it ahead of everything", () => {
    const doc = parse(
      preparePreviewDocument(
        '<html><head><script>1</script></head><body><base href="/blog/"><base href="/ignored/"></body></html>',
        { pageUrl: 'https://example.com/about/', adminOrigin: ADMIN_ORIGIN },
      ),
    );

    expect(doc.head.firstElementChild?.tagName).toBe('BASE');
    expect(doc.querySelector('base')?.getAttribute('href')).toBe('https://example.com/blog/');
    expect(doc.querySelector('base + script')?.textContent).toContain(JSON.stringify(ADMIN_ORIGIN));
  });

  it('takes no base from inside a <noscript>, which the frame reads as text', () => {
    const doc = parse(
      preparePreviewDocument(
        '<html><head><noscript><base href="/noscript/"></noscript></head><body><noscript><base href="/also-noscript/"></noscript><base href="/blog/"></body></html>',
        { pageUrl: 'https://example.com/about/', adminOrigin: ADMIN_ORIGIN },
      ),
    );

    expect(doc.querySelector('base')?.getAttribute('href')).toBe('https://example.com/blog/');
  });

  it("falls back to the page's address for a base the browser wouldn't use", () => {
    const doc = parse(
      preparePreviewDocument('<html><head><base href="data:,x"></head></html>', {
        pageUrl: 'https://example.com/about/',
        adminOrigin: ADMIN_ORIGIN,
      }),
    );

    expect(doc.querySelector('base')?.getAttribute('href')).toBe('https://example.com/about/');
  });

  it("keeps a closing script tag in the page's address inside the helper's script", () => {
    const doc = parse(
      preparePreviewDocument('<html><head></head></html>', {
        pageUrl: 'https://example.com/</script>/',
        adminOrigin: ADMIN_ORIGIN,
      }),
    );

    expect(doc.querySelectorAll('script')).toHaveLength(1);
    expect(doc.querySelector('script')?.textContent).toMatch(/\);$/);
  });

  it('keeps a page without a doctype in quirks mode, as on the site', () => {
    const doc = parse(
      preparePreviewDocument('<html><head></head><body></body></html>', {
        pageUrl: SITE_URL,
        adminOrigin: ADMIN_ORIGIN,
      }),
    );

    expect(doc.compatMode).toBe('BackCompat');
  });

  it('keeps a doctype behind comments or an XML declaration', () => {
    const doc = parse(
      preparePreviewDocument(
        '<?xml version="1.0"?>\n<!-- a --><!x>\n<!DOCTYPE html><html></html>',
        {
          pageUrl: SITE_URL,
          adminOrigin: ADMIN_ORIGIN,
        },
      ),
    );

    expect(doc.compatMode).toBe('CSS1Compat');
    expect(doc.head.firstElementChild?.tagName).toBe('BASE');
  });

  it('keeps a doctype behind empty comments', () => {
    const doc = parse(
      preparePreviewDocument('<!--><!---><!DOCTYPE html><html></html>', {
        pageUrl: SITE_URL,
        adminOrigin: ADMIN_ORIGIN,
      }),
    );

    expect(doc.compatMode).toBe('CSS1Compat');
    expect(doc.head.firstElementChild?.tagName).toBe('BASE');
  });

  it("keeps the page's own html and head attributes", () => {
    const doc = parse(
      preparePreviewDocument(
        '<!doctype html>\n<html lang="en" class="theme">\n<!-- head -->\n<head data-config=\'{"a":">"}\'><title>T</title></head></html>',
        { pageUrl: SITE_URL, adminOrigin: ADMIN_ORIGIN },
      ),
    );

    expect(doc.documentElement.lang).toBe('en');
    expect(doc.documentElement.className).toBe('theme');
    expect(doc.head.dataset.config).toBe('{"a":">"}');
    expect(doc.head.firstElementChild?.tagName).toBe('BASE');
  });

  it('drops a leading byte order mark, which would otherwise put the page in quirks mode', () => {
    const prepared = preparePreviewDocument('\uFEFF<!-- a --><!DOCTYPE html><html></html>', {
      pageUrl: SITE_URL,
      adminOrigin: ADMIN_ORIGIN,
    });

    expect(prepared.charCodeAt(0)).not.toBe(0xfeff);
    expect(parse(prepared).compatMode).toBe('CSS1Compat');
  });

  it('puts its elements first in the head of a page of many comments without a doctype', () => {
    const page = `${'<!-- comment -->'.repeat(2000)}<html></html>`;
    const doc = parse(
      preparePreviewDocument(page, { pageUrl: SITE_URL, adminOrigin: ADMIN_ORIGIN }),
    );

    expect(doc.head.firstElementChild?.tagName).toBe('BASE');
  });

  it('leaves the rest of the page as it was, including what a <noscript> in its head holds', () => {
    const page =
      '<!doctype html><html lang="en"><head><noscript><img src="https://pixel.example/tr"></noscript>' +
      '<link rel="stylesheet" href="/assets/screen.css"></head><body><p>Hi</p></body></html>';
    const prepared = preparePreviewDocument(page, { pageUrl: SITE_URL, adminOrigin: ADMIN_ORIGIN });

    expect(prepared.startsWith('<!doctype html><html lang="en"><head><base ')).toBe(true);
    expect(prepared.endsWith(page.slice(page.indexOf('<noscript>')))).toBe(true);
    const doc = parse(prepared);
    expect(doc.documentElement.lang).toBe('en');
    expect(doc.head.querySelector('base + script')).not.toBeNull();
  });

  // Each page has text the parser puts in the body ahead of its head, which the elements go before
  it.each([
    [
      'a no-break space before its html tag',
      '<!doctype html>\u00a0<html><head><title>T</title></head></html>',
      '\u00a0',
    ],
    [
      'a vertical tab before its head tag',
      '<!doctype html><html>\u000b<head><title>T</title></head></html>',
      '\u000b',
    ],
    [
      'a comment closed with --!> followed by an element',
      '<!doctype html><!-- a --!><p>Hi</p><!-- b --><html><head><title>T</title></head></html>',
      '<p>',
    ],
    [
      'a comment closed with --!> followed by an element, before its doctype',
      '<!-- a --!><p>Hi</p><!-- b --><!doctype html><html><head><title>T</title></head></html>',
      '<p>',
    ],
  ])('puts its elements first in the head of a page with %s', (_description, page, content) => {
    const prepared = preparePreviewDocument(page, { pageUrl: SITE_URL, adminOrigin: ADMIN_ORIGIN });

    expect(prepared.indexOf('<base ')).toBeLessThan(prepared.indexOf(content));
    expect(parse(prepared).head.firstElementChild?.tagName).toBe('BASE');
  });

  it('keeps the doctype first in a page with a no-break space after it', () => {
    const prepared = preparePreviewDocument('<!doctype html>\u00a0<html></html>', {
      pageUrl: SITE_URL,
      adminOrigin: ADMIN_ORIGIN,
    });

    expect(prepared.startsWith('<!doctype html><base ')).toBe(true);
    expect(parse(prepared).compatMode).toBe('CSS1Compat');
  });

  it('lets only the helper run, and shows no frames or plugins, in a page that runs none of its own scripts', () => {
    const page =
      '<!doctype html><html><head><title>T</title><script>1</script></head><body><script>2</script></body></html>';
    const prepared = preparePreviewDocument(page, {
      pageUrl: SITE_URL,
      adminOrigin: ADMIN_ORIGIN,
      withoutScripts: true,
    });

    expect(prepared.startsWith('<!doctype html><html><head><meta ')).toBe(true);
    const doc = parse(prepared);
    const policy = doc.head.firstElementChild!;
    expect(policy.getAttribute('http-equiv')).toBe('Content-Security-Policy');
    const nonce =
      /^script-src 'nonce-([A-Za-z0-9+/=]{24})'; object-src 'none'; frame-src 'none'$/.exec(
        policy.getAttribute('content')!,
      )?.[1];
    expect(nonce).toBeDefined();
    expect(policy.nextElementSibling?.tagName).toBe('BASE');
    const [helper, ...pageScripts] = Array.from(doc.querySelectorAll('script'));
    expect(helper.getAttribute('nonce')).toBe(nonce);
    expect(pageScripts.map((script) => script.getAttribute('nonce'))).toEqual([null, null]);
  });

  it('gives each render a nonce of its own', () => {
    const nonce = () =>
      parse(
        preparePreviewDocument('<html></html>', {
          pageUrl: SITE_URL,
          adminOrigin: ADMIN_ORIGIN,
          withoutScripts: true,
        }),
      )
        .querySelector('script')
        ?.getAttribute('nonce');

    expect(nonce()).not.toBe(nonce());
  });

  it('sets no policy for a page that runs its own scripts', () => {
    const doc = parse(
      preparePreviewDocument('<html></html>', { pageUrl: SITE_URL, adminOrigin: ADMIN_ORIGIN }),
    );

    expect(doc.querySelector('meta')).toBeNull();
    expect(doc.querySelector('script')?.hasAttribute('nonce')).toBe(false);
  });
});

describe('getPreviewableUrl', () => {
  it.each([
    ['the homepage', 'https://example.com/', 'https://example.com/'],
    ['a post', 'https://example.com/hello-world/', 'https://example.com/hello-world/'],
    [
      'a page with a query',
      'https://example.com/page/2/?ref=x',
      'https://example.com/page/2/?ref=x',
    ],
    ['a page with a hash', 'https://example.com/about/#team', 'https://example.com/about/'],
  ])('follows %s', (_description, value, expected) => {
    expect(getPreviewableUrl(value, SITE_URL)).toBe(expected);
  });

  it.each(['ghost', 'members', 'content', 'unsubscribe', 'webmentions', '.well-known', '.ghost'])(
    "ignores an address under Ghost's own path /%s/",
    (segment) => {
      expect(getPreviewableUrl(`https://example.com/${segment}/`, SITE_URL)).toBeNull();
    },
  );

  const badUrls: Array<[string, unknown]> = [
    ['on another origin', 'https://elsewhere.com/'],
    ['on another protocol', 'http://example.com/'],
    ["under Ghost's own paths, in capitals", 'https://example.com/GHOST/'],
    ["under Ghost's own paths, encoded", 'https://example.com/%67host/'],
    ["under Ghost's own paths, without a trailing slash", 'https://example.com/ghost'],
    ["under Ghost's own dotted paths, without a trailing slash", 'https://example.com/.ghost'],
    ["of a file under Ghost's own paths", 'https://example.com/content/images/photo.jpg'],
    ["under Ghost's own paths, behind a doubled slash", 'https://example.com//ghost/'],
    ["under Ghost's own paths, behind an encoded slash", 'https://example.com/%2Fghost/'],
    ['with an empty segment', 'https://example.com/about//team/'],
    ['of a file whose name has an encoded slash', 'https://example.com/about/%2Fghost.js'],
    ['with credentials', 'https://user:pw@example.com/'],
    ['that is a number', 42],
    ["that doesn't parse", 'not a url'],
  ];
  it.each(badUrls)('ignores an address %s', (_description, badUrl) => {
    expect(getPreviewableUrl(badUrl, SITE_URL)).toBeNull();
  });

  it('stays under a site in a subdirectory', () => {
    expect(getPreviewableUrl('https://example.com/blog/post/', 'https://example.com/blog/')).toBe(
      'https://example.com/blog/post/',
    );
    expect(getPreviewableUrl('https://example.com/other/', 'https://example.com/blog/')).toBeNull();
    expect(
      getPreviewableUrl('https://example.com/blog/ghost/', 'https://example.com/blog/'),
    ).toBeNull();
  });

  it('follows the root of a site in a subdirectory, written without its trailing slash', () => {
    expect(getPreviewableUrl('https://example.com/blog', 'https://example.com/blog/')).toBe(
      'https://example.com/blog',
    );
    expect(getPreviewableUrl('https://example.com/v1.2', 'https://example.com/v1.2/')).toBe(
      'https://example.com/v1.2',
    );
  });
});

describe('readPreviewMessage', () => {
  const frame = {} as Window;
  const expected = { source: frame, origin: 'https://renderer.example', siteUrl: SITE_URL };

  function event(data: unknown, overrides: Partial<{ source: unknown; origin: string }> = {}) {
    return {
      data,
      source: 'source' in overrides ? overrides.source : frame,
      origin: overrides.origin ?? expected.origin,
    } as MessageEvent;
  }

  it('reads the messages the helper sends', () => {
    expect(
      readPreviewMessage(
        event({
          [PREVIEW_MESSAGE_KEY]: 1,
          type: 'loaded',
          stylesheets: 3,
          failedStylesheets: 1,
          scripts: 2,
          failedScripts: 2,
        }),
        expected,
      ),
    ).toEqual({
      type: 'loaded',
      stylesheets: 3,
      failedStylesheets: 1,
      scripts: 2,
      failedScripts: 2,
    });
    expect(
      readPreviewMessage(event({ [PREVIEW_MESSAGE_KEY]: 1, type: 'scroll', y: 120 }), expected),
    ).toEqual({
      type: 'scroll',
      y: 120,
    });
    expect(
      readPreviewMessage(
        event({ [PREVIEW_MESSAGE_KEY]: 1, type: 'navigate', url: 'https://example.com/about/' }),
        expected,
      ),
    ).toEqual({ type: 'navigate', url: 'https://example.com/about/' });
    expect(
      readPreviewMessage(
        event({ [PREVIEW_MESSAGE_KEY]: 1, type: 'height', height: 1200.5 }),
        expected,
      ),
    ).toEqual({ type: 'height', height: 1201 });
  });

  it('clamps a height, and ignores one that is not a positive number', () => {
    expect(
      readPreviewMessage(
        event({ [PREVIEW_MESSAGE_KEY]: 1, type: 'height', height: 1e9 }),
        expected,
      ),
    ).toEqual({ type: 'height', height: 100_000 });
    for (const badHeight of [0, -5, '120', [120], Infinity, Number.NaN, undefined]) {
      expect(
        readPreviewMessage(
          event({ [PREVIEW_MESSAGE_KEY]: 1, type: 'height', height: badHeight }),
          expected,
        ),
      ).toBeNull();
    }
  });

  it('ignores messages from other windows and origins', () => {
    const message = { [PREVIEW_MESSAGE_KEY]: 1, type: 'scroll', y: 120 };
    expect(readPreviewMessage(event(message, { source: {} }), expected)).toBeNull();
    expect(readPreviewMessage(event(message, { source: null }), expected)).toBeNull();
    expect(
      readPreviewMessage(event(message, { origin: 'https://example.com' }), expected),
    ).toBeNull();
    expect(readPreviewMessage(event(message), { ...expected, source: null })).toBeNull();
  });

  it('ignores anything not shaped as the helper sends it', () => {
    expect(readPreviewMessage(event(null), expected)).toBeNull();
    expect(readPreviewMessage(event('scroll'), expected)).toBeNull();
    expect(readPreviewMessage(event({ type: 'scroll', y: 120 }), expected)).toBeNull();
    expect(
      readPreviewMessage(event({ [PREVIEW_MESSAGE_KEY]: 1, type: 'run' }), expected),
    ).toBeNull();
  });

  it("ignores a link to an address under Ghost's own paths", () => {
    expect(
      readPreviewMessage(
        event({ [PREVIEW_MESSAGE_KEY]: 1, type: 'navigate', url: 'https://example.com/ghost/' }),
        expected,
      ),
    ).toBeNull();
  });

  it('clamps numbers, and takes nothing else as one', () => {
    expect(
      readPreviewMessage(event({ [PREVIEW_MESSAGE_KEY]: 1, type: 'scroll', y: -5 }), expected),
    ).toEqual({
      type: 'scroll',
      y: 0,
    });
    expect(
      readPreviewMessage(event({ [PREVIEW_MESSAGE_KEY]: 1, type: 'scroll', y: 'x' }), expected),
    ).toEqual({
      type: 'scroll',
      y: 0,
    });
    expect(
      readPreviewMessage(event({ [PREVIEW_MESSAGE_KEY]: 1, type: 'scroll', y: 1e12 }), expected),
    ).toEqual({
      type: 'scroll',
      y: 10_000_000,
    });
    // Only numbers: a string, array or object that would convert to one is taken as nothing
    for (const y of ['120', [120], { valueOf: () => 120 }, Infinity, Number.NaN]) {
      expect(
        readPreviewMessage(event({ [PREVIEW_MESSAGE_KEY]: 1, type: 'scroll', y }), expected),
      ).toEqual({ type: 'scroll', y: 0 });
    }
    expect(
      readPreviewMessage(
        event({
          [PREVIEW_MESSAGE_KEY]: 1,
          type: 'loaded',
          stylesheets: 1.5,
          failedStylesheets: -1,
          scripts: '2',
          failedScripts: [2],
        }),
        expected,
      ),
    ).toEqual({
      type: 'loaded',
      stylesheets: 0,
      failedStylesheets: 0,
      scripts: 0,
      failedScripts: 0,
    });
  });

  it('takes a missing number as nothing, and ignores a link without an address', () => {
    expect(
      readPreviewMessage(event({ [PREVIEW_MESSAGE_KEY]: 1, type: 'loaded', scripts: 2 }), expected),
    ).toEqual({
      type: 'loaded',
      stylesheets: 0,
      failedStylesheets: 0,
      scripts: 2,
      failedScripts: 0,
    });
    expect(
      readPreviewMessage(event({ [PREVIEW_MESSAGE_KEY]: 1, type: 'scroll' }), expected),
    ).toEqual({ type: 'scroll', y: 0 });
    expect(
      readPreviewMessage(event({ [PREVIEW_MESSAGE_KEY]: 1, type: 'navigate' }), expected),
    ).toBeNull();
  });
});
