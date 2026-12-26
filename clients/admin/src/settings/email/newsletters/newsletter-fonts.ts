// The "System mono" font choice for newsletter headings and body text.

export const MONO_FONT_CATEGORY = 'mono';

/** The font category the email draws: without the design options it draws mono as sans-serif. */
export const effectiveFontCategory = (category: string, designOptions: boolean) =>
  !designOptions && category === MONO_FONT_CATEGORY ? 'sans_serif' : category;

/** The platform's own monospace font: SF Mono on Apple, Consolas on Windows, Menlo/monospace elsewhere. */
export const SYSTEM_MONO_CLASS =
  '[font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace]';

/** Mono glyphs run wide, so body text is a step smaller than serif (18px) and sans (17px). */
export const MONO_BODY_FONT_SIZE = { desktop: 16, mobile: 15 };

/** Mono body text reads loose at its default spacing, so it's pulled in slightly. */
export const MONO_BODY_TRACKING_CLASS = 'tracking-[-0.02em]';
