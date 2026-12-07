import { RENDERER_VERSION, getRendererUrl } from './renderer';

const ADMIN_ORIGIN = 'https://admin.example.com';
const SITE_URL = 'https://site.example.com/';

describe('preview renderer', () => {
  describe('getRendererUrl', () => {
    it("is the renderer's versioned page in the configured directory", () => {
      expect(getRendererUrl('https://embeds.example.net/', ADMIN_ORIGIN, SITE_URL)?.href).toBe(
        `https://embeds.example.net/v${RENDERER_VERSION}.html`,
      );
      expect(
        getRendererUrl('https://embeds.example.net/renderer', ADMIN_ORIGIN, SITE_URL)?.href,
      ).toBe(`https://embeds.example.net/renderer/v${RENDERER_VERSION}.html`);
    });

    it.each([
      ['no setting', undefined],
      ['a blank setting', ''],
      ["Admin's own hostname", 'https://admin.example.com/renderer/'],
      ["Admin's hostname on another port", 'https://admin.example.com:8443/renderer/'],
      ["the site's own hostname", 'https://site.example.com/renderer/'],
      ["the site's hostname on another port", 'https://site.example.com:8443/renderer/'],
      ['a non-http URL', 'ftp://embeds.example.net/'],
      ['an unparsable URL', 'not a url'],
      ['http under an https Admin, which the browser would block', 'http://embeds.example.net/'],
    ])('is null for %s', (_description, value) => {
      expect(getRendererUrl(value, ADMIN_ORIGIN, SITE_URL)).toBeNull();
    });

    it('is null for an http Admin off this machine, which the renderer refuses to be framed by', () => {
      expect(
        getRendererUrl('https://embeds.example.net/', 'http://192.168.1.5:2368', SITE_URL),
      ).toBeNull();
      expect(
        getRendererUrl('https://embeds.example.net/', 'http://ghost.internal', SITE_URL),
      ).toBeNull();
    });

    it.each(['http://localhost:2368', 'http://site.localhost:2368', 'http://127.0.0.1:2368'])(
      'uses the renderer for an http Admin on this machine, %s',
      (adminOrigin) => {
        expect(
          getRendererUrl('https://embeds.example.net/', adminOrigin, `${adminOrigin}/`),
        ).not.toBeNull();
      },
    );

    it.each(['http://localhost:2368', 'http://main.ghost.localhost:2368'])(
      "uses development's own renderer for Admin and the site at %s",
      (origin) => {
        expect(getRendererUrl('http://embed.localhost:2368/', origin, `${origin}/`)?.href).toBe(
          `http://embed.localhost:2368/v${RENDERER_VERSION}.html`,
        );
      },
    );
  });
});
