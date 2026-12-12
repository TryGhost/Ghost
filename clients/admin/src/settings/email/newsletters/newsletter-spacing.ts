// Newsletter content width and line spacing presets, as the Admin preview draws them.
//
// Every option is a value we have chosen and checked, so any combination of
// content width and line spacing looks right. Tune values here.

export type PreviewDevice = 'desktop' | 'mobile';

export interface ContentWidthValues {
  /** Side gutter on each side of the text, inside the 600px email column. */
  desktop: number;
  /** Total side gutter on each side on phones (today: 10px spacing + 10px padding). */
  mobile: number;
}

export interface LineSpacingValues {
  /** Unitless line height for body text (paragraphs, lists, quotes). */
  lineHeight: number;
  /** Gap below paragraphs, in em. Follows line height so the rhythm holds. */
  paragraphGap: number;
}

export type ContentWidth = 'wide' | 'medium' | 'narrow';
export type LineSpacing = 'tight' | 'default' | 'loose';

// Spread across the range of the original margin slider (20–72px), so no option is
// tighter than today's emails. Wide matches today and is the default.
export const CONTENT_WIDTHS: Record<ContentWidth, ContentWidthValues> = {
  wide: { desktop: 20, mobile: 20 }, // today
  medium: { desktop: 44, mobile: 24 },
  narrow: { desktop: 72, mobile: 28 },
};

export const LINE_SPACINGS: Record<LineSpacing, LineSpacingValues> = {
  tight: { lineHeight: 1.5, paragraphGap: 1.41 },
  default: { lineHeight: 1.6, paragraphGap: 1.5 }, // today
  loose: { lineHeight: 1.7, paragraphGap: 1.6 },
};

export interface NewsletterSpacing {
  contentWidth: ContentWidth;
  lineSpacing: LineSpacing;
}

export const DEFAULT_SPACING: NewsletterSpacing = {
  contentWidth: 'wide',
  lineSpacing: 'default',
};

export type NewsletterLayout = 'flat' | 'card';

// On phones the real email (styles.hbs, `@media (max-width: 620px)`) doesn't use one gutter.
// Its tables get the phone gutter less 10px of border spacing, and only the post text and
// footer sit in a `.wrapper` cell that adds the other 10px. So the header (header image,
// publication info, post title, byline and feature image) and the feedback, latest posts
// and subscription sections sit 10px closer to the screen edge than the post text.
export const PHONE_WRAPPER_PADDING = 10;

// On phones the flat email's content sits 4px in from the screen edge at any width. The card
// fills the screen.
export const PHONE_FLAT_EDGE = 4;

export interface ResolvedNewsletterSpacing {
  /** Side gutter in px for the post text and footer on the given device. */
  gutter: number;
  /**
   * Side gutter in px for the header and the feedback, latest posts and subscription sections.
   * The same as `gutter` on desktop; 10px less on phones, as in the real email.
   */
  outerGutter: number;
  /** Unitless body line height. */
  lineHeight: number;
  /** Gap below paragraphs, in em. */
  paragraphGap: number;
}

/** Looks up the px/em values for the chosen options on a device. */
export function resolveNewsletterSpacing(
  spacing: NewsletterSpacing,
  device: PreviewDevice,
  layout: NewsletterLayout = 'flat',
): ResolvedNewsletterSpacing {
  const lineSpacing = LINE_SPACINGS[spacing.lineSpacing];
  const { desktop, mobile } = CONTENT_WIDTHS[spacing.contentWidth];
  const phoneEdge = layout === 'flat' ? PHONE_FLAT_EDGE : 0;

  return {
    gutter: device === 'mobile' ? mobile + phoneEdge : desktop,
    outerGutter: device === 'mobile' ? mobile - PHONE_WRAPPER_PADDING + phoneEdge : desktop,
    lineHeight: lineSpacing.lineHeight,
    paragraphGap: lineSpacing.paragraphGap,
  };
}
