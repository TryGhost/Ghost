import { transformPortalAnchorToRelative } from '../../src/utils/transform-portal-anchor-to-relative';

// NOTE: window.location.origin = http://localhost:3000

describe('transformPortalAnchorToRelative', function () {
  test('ignores anchors without an href', function () {
    const anchor = document.createElement('a');

    expect(() => transformPortalAnchorToRelative(anchor)).not.toThrow();
    expect(anchor.hasAttribute('href')).toBe(false);
  });

  test.each(['http://[invalid/#/portal/signup', 'https://example.com:invalid/#/share'])(
    'ignores malformed URLs without interrupting Portal initialization: %s',
    (href) => {
      const anchor = document.createElement('a');
      anchor.setAttribute('href', href);

      expect(() => transformPortalAnchorToRelative(anchor)).not.toThrow();
      expect(anchor.getAttribute('href')).toBe(href);
    },
  );

  test('ignores non-portal links', function () {
    const anchor = document.createElement('a');
    anchor.setAttribute('href', 'http://localhost:3000/#/signup');
    transformPortalAnchorToRelative(anchor);

    expect(anchor.getAttribute('href')).toBe('http://localhost:3000/#/signup');
  });

  test('ignores already-relative links', function () {
    const anchor = document.createElement('a');
    anchor.setAttribute('href', '#/portal/signup');
    transformPortalAnchorToRelative(anchor);

    expect(anchor.getAttribute('href')).toBe('#/portal/signup');
  });

  test('ignores already-relative share links', function () {
    const anchor = document.createElement('a');
    anchor.setAttribute('href', '#/share');
    transformPortalAnchorToRelative(anchor);

    expect(anchor.getAttribute('href')).toBe('#/share');
  });

  test('ignores external links', function () {
    const anchor = document.createElement('a');
    anchor.setAttribute('href', 'https://example.com/#/portal/signup');
    transformPortalAnchorToRelative(anchor);

    expect(anchor.getAttribute('href')).toBe('https://example.com/#/portal/signup');
  });

  test('converts absolute to a relative link', function () {
    const anchor = document.createElement('a');
    anchor.setAttribute('href', 'http://localhost:3000/#/portal/signup');
    transformPortalAnchorToRelative(anchor);

    expect(anchor.getAttribute('href')).toBe('#/portal/signup');
  });

  test('converts absolute share links to relative links', function () {
    const anchor = document.createElement('a');
    anchor.setAttribute('href', 'http://localhost:3000/#/share');
    transformPortalAnchorToRelative(anchor);

    expect(anchor.getAttribute('href')).toBe('#/share');
  });
});
