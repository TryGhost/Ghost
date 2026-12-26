// The Card layout turns the email's 600px column into a card on top of the page colour.

/** Flat is today's look; Card puts the content on a card. */
export type NewsletterLayout = 'flat' | 'card';

export type CardCorners = 'square' | 'rounded';

/**
 * Page colour gap on all four sides of the card on desktop: (700 - 600) / 2 in the 700px preview
 * window, so the card stays 600px wide unless a scrollbar narrows the window. Phones show no gap:
 * the card fills the screen.
 */
export const CARD_PAGE_BAND_PX = 50;

/** Corner radius of the card when corners are 'rounded' (desktop only; phones are always square). */
export const CARD_RADIUS_PX = 12;
