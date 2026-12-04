import type { CardCorners, NewsletterLayout } from './newsletter-card';
import type { ContentWidth, LineSpacing } from './newsletter-spacing';
import type { DividerStyle } from './newsletter-divider';
import type { Newsletter } from '@tryghost/admin-x-framework/api/newsletters';

/** The newsletter design options fields. Core versions before 6.82 don't return them. */
export const DESIGN_OPTION_FIELDS = [
  'layout',
  'card_color',
  'card_corners',
  'content_width',
  'line_spacing',
  'divider_style',
  'show_byline',
  'show_view_in_browser',
] as const satisfies readonly (keyof Newsletter)[];

/** True when the server returned every design option field, so they can be shown and saved. */
export function hasDesignOptions(newsletter: Newsletter): boolean {
  return DESIGN_OPTION_FIELDS.every((field) => newsletter[field] !== undefined);
}

/** A newsletter's design options, with any missing or unknown value replaced by its default. */
export interface NewsletterDesign {
  layout: NewsletterLayout;
  /** A hex colour, or null for the default white card. */
  cardColor: string | null;
  cardCorners: CardCorners;
  contentWidth: ContentWidth;
  lineSpacing: LineSpacing;
  dividerStyle: DividerStyle;
  showByline: boolean;
  showViewInBrowser: boolean;
}

/** The defaults Core gives new newsletters. */
export const DEFAULT_NEWSLETTER_DESIGN: NewsletterDesign = {
  layout: 'flat',
  cardColor: null,
  cardCorners: 'rounded',
  contentWidth: 'default',
  lineSpacing: 'default',
  dividerStyle: 'thin',
  showByline: true,
  showViewInBrowser: true,
};

const LAYOUTS: readonly NewsletterLayout[] = ['flat', 'card'];
const CARD_CORNERS: readonly CardCorners[] = ['square', 'rounded'];
const CONTENT_WIDTHS: readonly ContentWidth[] = ['narrow', 'default', 'wide'];
const LINE_SPACINGS: readonly LineSpacing[] = ['tight', 'default', 'loose'];
const DIVIDER_STYLES: readonly DividerStyle[] = ['thin', 'dots', 'short'];

function oneOf<T extends string>(
  value: string | null | undefined,
  options: readonly T[],
  fallback: T,
): T {
  return options.find((option) => option === value) ?? fallback;
}

export function newsletterDesign(newsletter: Newsletter): NewsletterDesign {
  const defaults = DEFAULT_NEWSLETTER_DESIGN;

  return {
    layout: oneOf(newsletter.layout, LAYOUTS, defaults.layout),
    cardColor: newsletter.card_color ?? defaults.cardColor,
    cardCorners: oneOf(newsletter.card_corners, CARD_CORNERS, defaults.cardCorners),
    contentWidth: oneOf(newsletter.content_width, CONTENT_WIDTHS, defaults.contentWidth),
    lineSpacing: oneOf(newsletter.line_spacing, LINE_SPACINGS, defaults.lineSpacing),
    dividerStyle: oneOf(newsletter.divider_style, DIVIDER_STYLES, defaults.dividerStyle),
    showByline: newsletter.show_byline ?? defaults.showByline,
    showViewInBrowser: newsletter.show_view_in_browser ?? defaults.showViewInBrowser,
  };
}

const VALID_HEX = /^#([0-9a-f]{3}){1,2}$/i;

/** The card's colour when the layout is Card, otherwise undefined (flat, no card). */
export function cardBackgroundColor(design: NewsletterDesign): string | undefined {
  if (design.layout !== 'card') {
    return undefined;
  }

  return design.cardColor && VALID_HEX.test(design.cardColor) ? design.cardColor : '#ffffff';
}
