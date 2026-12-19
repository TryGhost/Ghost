import { textColorForBackgroundColor } from '@tryghost/color-utils';

const DEFAULT_ACCENT_COLOR = '#15212A';
const DEFAULT_DIVIDER_COLOR = '#e0e7eb';
const VALID_HEX_REGEX = /^#([0-9a-f]{3}){1,2}$/i;

const isValidHexColor = (value: unknown): value is string =>
  typeof value === 'string' && VALID_HEX_REGEX.test(value);

const getHexColor = (value: unknown, fallback: string): string =>
  isValidHexColor(value) ? value : fallback;

const isDark = (color: string): boolean =>
  textColorForBackgroundColor(color).hex().toLowerCase() === '#ffffff';

type EmailDesignSettings = {
  accentColor?: unknown;
  backgroundColor?: unknown;
  buttonColor?: unknown;
  buttonCorners?: unknown;
  buttonStyle?: unknown;
  dividerColor?: unknown;
  headerBackgroundColor?: unknown;
  imageCorners?: unknown;
  linkColor?: unknown;
  linkStyle?: unknown;
  postTitleColor?: unknown;
  sectionTitleColor?: unknown;
  titleFontWeight?: unknown;
};

export const getEmailDesign = (settings: EmailDesignSettings) => {
  const accentColor = getHexColor(settings.accentColor, DEFAULT_ACCENT_COLOR);

  const accentContrastColor = textColorForBackgroundColor(accentColor).hex();

  const backgroundColor = getHexColor(settings.backgroundColor, '#ffffff');

  const buttonCorners = typeof settings.buttonCorners === 'string' ? settings.buttonCorners : null;

  let buttonBorderRadius;
  switch (buttonCorners) {
    case 'square':
      buttonBorderRadius = '0';
      break;
    case 'pill':
      buttonBorderRadius = '9999px';
      break;
    default:
      buttonBorderRadius = '6px';
      break;
  }

  let buttonColor;
  switch (settings.buttonColor) {
    case 'accent':
      buttonColor = accentColor;
      break;
    case null:
      buttonColor = textColorForBackgroundColor(backgroundColor).hex();
      break;
    default:
      buttonColor = getHexColor(settings.buttonColor, accentColor);
      break;
  }

  let dividerColor;
  if (settings.dividerColor === 'accent') {
    dividerColor = accentColor;
  } else {
    dividerColor = getHexColor(settings.dividerColor, DEFAULT_DIVIDER_COLOR);
  }

  let headerBackgroundColor;
  if (settings.headerBackgroundColor === 'accent') {
    headerBackgroundColor = accentColor;
  } else if (isValidHexColor(settings.headerBackgroundColor)) {
    headerBackgroundColor = settings.headerBackgroundColor;
  } else {
    headerBackgroundColor = null;
  }

  const imageCorners = typeof settings.imageCorners === 'string' ? settings.imageCorners : null;

  let linkColor;
  switch (settings.linkColor) {
    case 'accent':
      linkColor = accentColor;
      break;
    case null:
      linkColor = textColorForBackgroundColor(backgroundColor).hex();
      break;
    default:
      linkColor = getHexColor(settings.linkColor, accentColor);
      break;
  }

  let postTitleColor;
  if (settings.postTitleColor === 'accent') {
    postTitleColor = accentColor;
  } else if (isValidHexColor(settings.postTitleColor)) {
    postTitleColor = settings.postTitleColor;
  } else {
    const postTitleBackgroundColor = headerBackgroundColor || backgroundColor;
    postTitleColor = textColorForBackgroundColor(postTitleBackgroundColor).hex();
  }

  let sectionTitleColor;
  if (settings.sectionTitleColor === 'accent') {
    sectionTitleColor = accentColor;
  } else if (isValidHexColor(settings.sectionTitleColor)) {
    sectionTitleColor = settings.sectionTitleColor;
  } else {
    sectionTitleColor = null;
  }

  let titleWeight;
  switch (settings.titleFontWeight) {
    case 'normal':
      titleWeight = 400;
      break;
    case 'medium':
      titleWeight = 500;
      break;
    case 'semibold':
      titleWeight = 600;
      break;
    default:
      titleWeight = 700;
      break;
  }

  return {
    accentColor,
    accentContrastColor,
    backgroundColor,
    backgroundIsDark: isDark(backgroundColor),
    buttonBorderRadius,
    buttonColor,
    buttonCorners,
    buttonStyle: typeof settings.buttonStyle === 'string' ? settings.buttonStyle : null,
    buttonTextColor: textColorForBackgroundColor(buttonColor).hex(),
    dividerColor,
    hasOutlineButtons: settings.buttonStyle === 'outline',
    hasRoundedImageCorners: imageCorners === 'rounded',
    headerBackgroundColor,
    headerBackgroundIsDark: isDark(headerBackgroundColor || backgroundColor),
    imageCorners,
    linkColor,
    linkStyle: typeof settings.linkStyle === 'string' ? settings.linkStyle : 'underline',
    postTitleColor,
    sectionTitleColor,
    textColor: textColorForBackgroundColor(backgroundColor).hex(),
    // Some consumers want the weight as is (`titleFontWeight`) where others want it as a stringified number (`titleWeight`).
    titleFontWeight: typeof settings.titleFontWeight === 'string' ? settings.titleFontWeight : null,
    titleStrongWeight: String(titleWeight < 700 ? 700 : 800),
    titleWeight: String(titleWeight),
  };
};

// Newsletter design options, behind the private `newsletterDesignOptions` flag.
// The Admin preview uses the same values
// (clients/admin/src/settings/email/newsletters/newsletter-spacing.ts).
//
// The email partials are shared with welcome emails, so every template that uses
// them needs these values. A missing or unknown setting falls back to today's look
// (flat layout, content width wide, line spacing default, thin dividers, byline
// and View in browser shown).

// On phones `.wrapper` adds 10px padding inside the table's border spacing.
const MOBILE_WRAPPER_PADDING = 10;

// `wide` is today's look and the default.
const CONTENT_WIDTHS = {
  wide: { desktop: 20, mobile: 20 },
  medium: { desktop: 44, mobile: 24 },
  narrow: { desktop: 72, mobile: 28 },
} as const;

// `textLineHeight` is for text set directly in the content cell, callouts and
// toggles. Today it sits 0.1 below paragraphs, and each preset keeps that step.
const LINE_SPACINGS = {
  tight: { lineHeight: 1.5, textLineHeight: 1.4, paragraphGap: 1.41 },
  default: { lineHeight: 1.6, textLineHeight: 1.5, paragraphGap: 1.5 },
  loose: { lineHeight: 1.7, textLineHeight: 1.6, paragraphGap: 1.6 },
} as const;

// Dividers inside the post. The members-only divider and section lines stay thin.
const DIVIDER_STYLES = ['thin', 'dots', 'short'] as const;

// Layout: Card puts the header, body and footer on one 600px card, with the
// background colour as the page around it. The Admin preview uses the same values
// (clients/admin/src/settings/email/newsletters/newsletter-card.ts).
const CARD_PAGE_GAP = 50;
const CARD_RADIUS = 12;

const getPreset = <T extends object>(presets: T, value: unknown, fallback: keyof T): T[keyof T] =>
  typeof value === 'string' && Object.hasOwn(presets, value)
    ? presets[value as keyof T]
    : presets[fallback];

type EmailDesignOptionsSettings = {
  backgroundColor?: unknown;
  cardColor?: unknown;
  cardCorners?: unknown;
  contentWidth?: unknown;
  dividerStyle?: unknown;
  layout?: unknown;
  lineSpacing?: unknown;
  showByline?: unknown;
  showViewInBrowser?: unknown;
};

export const getEmailDesignOptions = (settings: EmailDesignOptionsSettings = {}) => {
  const contentWidth = getPreset(CONTENT_WIDTHS, settings.contentWidth, 'wide');
  const lineSpacing = getPreset(LINE_SPACINGS, settings.lineSpacing, 'default');

  return {
    // The card layout. Phones get no page gap and square corners.
    hasCardLayout: settings.layout === 'card',
    cardColor: getHexColor(settings.cardColor, '#ffffff'),
    // Desktop corner radius in px; 0 for square corners
    cardRadius: settings.cardCorners === 'square' ? 0 : CARD_RADIUS,
    // Page colour gap around the card on desktop, in px
    cardPageGap: CARD_PAGE_GAP,
    pageBackgroundColor: getHexColor(settings.backgroundColor, '#ffffff'),
    // Side gutter in px. Desktop is the table's border spacing; on phones the
    // border spacing plus `.wrapper` padding adds up to `contentGutterMobile`.
    contentGutter: contentWidth.desktop,
    contentGutterMobile: contentWidth.mobile,
    contentGutterMobileSpacing: contentWidth.mobile - MOBILE_WRAPPER_PADDING,
    // Paragraphs, lists and quotes
    contentLineHeight: lineSpacing.lineHeight,
    // Gap below paragraphs, lists and quotes, in em
    contentParagraphGap: lineSpacing.paragraphGap,
    // The content cell, callout text and toggle content
    contentTextLineHeight: lineSpacing.textLineHeight,
    // Passed to the Lexical renderer for dividers inside the post
    dividerStyle: DIVIDER_STYLES.find((style) => style === settings.dividerStyle) ?? 'thin',
    // Line spacing is for the post's reading text. When it isn't today's, the
    // footer, latest posts and paywall text are held at today's spacing.
    hasCustomLineSpacing: lineSpacing !== LINE_SPACINGS.default,
    showByline: settings.showByline !== false,
    showViewInBrowser: settings.showViewInBrowser !== false,
  };
};

type EmailLayoutOptions = Pick<
  ReturnType<typeof getEmailDesignOptions>,
  'hasCardLayout' | 'cardColor'
>;

/**
 * A newsletter's colours. In the card layout the content sits on the card, so
 * the text, link, button, title and divider colours that follow the background
 * colour follow the card colour instead, and `backgroundColor` is the card's.
 * The newsletter's background colour is only the page around the card
 * (`pageBackgroundColor`). Other layouts get exactly `getEmailDesign`.
 */
export const getNewsletterEmailDesign = (
  settings: EmailDesignSettings,
  { hasCardLayout, cardColor }: EmailLayoutOptions,
) => getEmailDesign(hasCardLayout ? { ...settings, backgroundColor: cardColor } : settings);
