import { afterEach, describe, expect, it } from 'vitest';
import { loadCustomFonts } from './load-custom-fonts';

const fontLinks = () =>
  Array.from(document.head.querySelectorAll<HTMLLinkElement>('link[data-settings-custom-font]'));

describe('loadCustomFonts', () => {
  afterEach(() => {
    fontLinks().forEach((link) => link.remove());
  });

  it('adds one stylesheet link per font family', () => {
    loadCustomFonts();

    const links = fontLinks();
    expect(links).toHaveLength(20);
    expect(links.every((link) => link.rel === 'stylesheet')).toBe(true);
    expect(links.map((link) => link.href)).toContain(
      'https://fonts.bunny.net/css?family=space-grotesk:700',
    );
  });

  it('does not add the links twice', () => {
    loadCustomFonts();
    loadCustomFonts();

    expect(fontLinks()).toHaveLength(20);
  });

  it('leaves Inter to the font Admin bundles', () => {
    loadCustomFonts();

    expect(fontLinks().some((link) => link.href.includes('family=inter'))).toBe(false);
  });
});
