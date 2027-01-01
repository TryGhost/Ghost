import { describe, expect, it } from 'vitest';
import type { Newsletter } from '@tryghost/admin-x-framework/api/newsletters';
import {
  DEFAULT_NEWSLETTER_DESIGN,
  cardBackgroundColor,
  hasDesignOptions,
  newsletterDesign,
} from './newsletter-design';

const designFields = {
  layout: 'card',
  card_color: '#f4f1ea',
  card_corners: 'square',
  content_width: 'narrow',
  line_spacing: 'loose',
  divider_style: 'dots',
  show_byline: false,
  show_view_in_browser: false,
} satisfies Partial<Newsletter>;

// Only the design fields matter here; the rest of the newsletter is irrelevant.
const newsletterWith = (fields: Partial<Newsletter>) => fields as Newsletter;

describe('hasDesignOptions', () => {
  it('is true when the server returns every design field, even a null card colour', () => {
    expect(hasDesignOptions(newsletterWith({ ...designFields, card_color: null }))).toBe(true);
  });

  it('is false when an older server leaves the design fields out', () => {
    expect(hasDesignOptions(newsletterWith({}))).toBe(false);
    expect(hasDesignOptions(newsletterWith({ ...designFields, show_byline: undefined }))).toBe(
      false,
    );
  });
});

describe('newsletterDesign', () => {
  it('reads the saved design options', () => {
    expect(newsletterDesign(newsletterWith(designFields))).toEqual({
      layout: 'card',
      cardColor: '#f4f1ea',
      cardCorners: 'square',
      contentWidth: 'narrow',
      lineSpacing: 'loose',
      dividerStyle: 'dots',
      showByline: false,
      showViewInBrowser: false,
    });
  });

  it('falls back to the defaults for missing, null or unknown values', () => {
    expect(newsletterDesign(newsletterWith({}))).toEqual(DEFAULT_NEWSLETTER_DESIGN);
    expect(
      newsletterDesign(
        newsletterWith({
          layout: 'magazine',
          card_corners: null,
          content_width: 'huge',
          line_spacing: null,
          divider_style: 'solid',
          show_byline: null,
          show_view_in_browser: null,
        }),
      ),
    ).toEqual(DEFAULT_NEWSLETTER_DESIGN);
  });
});

describe('cardBackgroundColor', () => {
  const card = { ...DEFAULT_NEWSLETTER_DESIGN, layout: 'card' as const };

  it('has no card colour in the flat layout, whatever colour is saved', () => {
    expect(cardBackgroundColor({ ...card, layout: 'flat', cardColor: '#000000' })).toBeUndefined();
  });

  it('uses the saved card colour in the card layout', () => {
    expect(cardBackgroundColor({ ...card, cardColor: '#f4f1ea' })).toBe('#f4f1ea');
  });

  it('uses white for the default (null) or an invalid card colour', () => {
    expect(cardBackgroundColor({ ...card, cardColor: null })).toBe('#ffffff');
    expect(cardBackgroundColor({ ...card, cardColor: 'not-a-colour' })).toBe('#ffffff');
  });
});
