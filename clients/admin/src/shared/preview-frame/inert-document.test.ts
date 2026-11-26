import { prepareInertDocument } from './inert-document';

function parse(html: string) {
  return new DOMParser().parseFromString(html, 'text/html');
}

describe('prepareInertDocument', () => {
  it('opens links in a new tab, and removes a refresh', () => {
    const doc = parse(
      prepareInertDocument(
        `<html><head><meta http-equiv="Refresh" content="0;url=https://elsewhere.example/"></head><body>
          <a href="https://example.com/post/">Read</a>
          <map><area href="https://example.com/map/"></map>
          <svg><a href="https://example.com/svg/"><text>SVG</text></a><a xlink:href="https://example.com/xlink/"><text>XLink</text></a></svg>
          <a name="anchor-only">Not a link</a>
        </body></html>`,
      ),
    );

    expect(doc.querySelectorAll('meta[http-equiv]')).toHaveLength(0);
    const links = Array.from(doc.querySelectorAll('a, area')).filter(
      (link) => link.getAttribute('name') !== 'anchor-only',
    );
    expect(links).toHaveLength(4);
    for (const link of links) {
      expect(link.getAttribute('target')).toBe('_blank');
      expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    }
    expect(doc.querySelector('a[name="anchor-only"]')?.hasAttribute('target')).toBe(false);
  });

  it("opens in a new tab even the links it can't see, through the base", () => {
    const doc = parse(prepareInertDocument('<html><head></head><body><p>Hi</p></body></html>'));

    expect(doc.head.firstElementChild?.tagName).toBe('BASE');
    expect(doc.querySelector('base')?.getAttribute('target')).toBe('_blank');
    expect(doc.body.innerHTML).toBe('<p>Hi</p>');
  });

  it("opens links in a new tab over the email's own base target", () => {
    const doc = parse(
      prepareInertDocument('<html><head><base target="_self"></head><body></body></html>'),
    );

    expect(doc.querySelector('base[target]')?.getAttribute('target')).toBe('_blank');
  });

  it("leaves the email's own base address as it is", () => {
    const doc = parse(
      prepareInertDocument(
        '<html><head><base href="https://cdn.example.com/" target="_self"></head><body></body></html>',
      ),
    );

    const [admin, own] = Array.from(doc.querySelectorAll('base'));
    expect(admin.hasAttribute('href')).toBe(false);
    expect(admin.getAttribute('target')).toBe('_blank');
    expect(own.getAttribute('href')).toBe('https://cdn.example.com/');
  });

  it('leaves declarative shadow roots as plain templates', () => {
    const doc = parse(
      prepareInertDocument(
        `<html><body><div><template shadowrootmode="open"><a href="https://example.com/">Read</a>
          <template shadowroot="closed"></template></template></div></body></html>`,
      ),
    );

    const outer = doc.querySelector('template')!;
    expect(outer.hasAttribute('shadowrootmode')).toBe(false);
    expect(outer.content.querySelector('template')?.hasAttribute('shadowroot')).toBe(false);
  });
});
