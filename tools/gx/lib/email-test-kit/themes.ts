// The email test kit's themes: one dedicated newsletter set up several ways, each
// rendered from the kit's own post. Between them the themes use every allowed value
// of every newsletter design setting (test/email-test-kit.test.ts checks this
// against Ghost's schema), so a client problem with any option shows up in one file.

export type SettingValue = string | boolean | null;
export type DesignSettings = Record<string, SettingValue>;

export type Theme = {
  id: string;
  file: string;
  title: string;
  // One sentence on what the file is for, for the guide.
  summary: string;
  // Who the email is rendered for. Paid members see the whole post; free members
  // see it up to the paywall, followed by the upgrade prompt.
  memberStatus: 'paid' | 'free';
  // What this theme changes from a fresh newsletter's settings.
  settings: DesignSettings;
  // Renders with the site's default newsletter as it is set up now, read-only,
  // instead of the kit's own newsletter. Its settings come from the site, so it is
  // not part of the every-option coverage.
  siteDefault?: true;
  // Renders a post of a few lines instead of the kit's long one, so the end of the
  // email sits right under the header.
  shortPost?: true;
  // What to check in this file, in plain words.
  lookFor: string[];
};

// Fixed public images. Email testing services can't reach a local Ghost, so every
// image in the kit comes from one of these.
export const PUBLIC_IMAGES = {
  headerImage:
    'https://images.unsplash.com/photo-1657816793628-191deb91e20f?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&q=80&w=1200',
  featureImage:
    'https://images.unsplash.com/photo-1702377168432-ac8b5e387998?q=80&w=2000&auto=format&fit=crop',
  siteIcon: 'https://static.ghost.org/v2.0.0/images/ghost.png',
  avatar: 'https://static.ghost.org/v4.0.0/images/ghost-user.png',
  thumbnail: 'https://static.ghost.org/v4.0.0/images/feature-image.jpg',
  // Stands in for the golden post's Wikimedia picture, which Wikimedia doesn't
  // serve to email testing services.
  postImage:
    'https://images.unsplash.com/photo-1570042225831-d98fa7577f1e?q=80&w=2000&auto=format&fit=crop',
} as const;

// A fresh newsletter's design settings, as Ghost's schema defines them.
export const DEFAULT_SETTINGS: DesignSettings = {
  header_image: null,
  show_header_icon: true,
  show_header_title: true,
  show_header_name: true,
  show_post_title_section: true,
  show_excerpt: false,
  show_feature_image: true,
  show_byline: true,
  show_view_in_browser: true,
  title_font_category: 'sans_serif',
  title_font_weight: 'bold',
  title_alignment: 'center',
  body_font_category: 'sans_serif',
  background_color: 'light',
  header_background_color: 'transparent',
  post_title_color: null,
  section_title_color: null,
  divider_color: null,
  button_color: 'accent',
  link_color: 'accent',
  button_corners: 'rounded',
  button_style: 'fill',
  link_style: 'underline',
  image_corners: 'square',
  layout: 'flat',
  card_color: null,
  card_corners: 'rounded',
  content_width: 'wide',
  line_spacing: 'default',
  divider_style: 'thin',
  feedback_enabled: false,
  show_comment_cta: true,
  show_subscription_details: false,
  show_latest_posts: false,
  show_share_button: false,
  show_badge: true,
  footer_content: null,
};

// Plain names for the settings, used in messages and the guide.
export const SETTING_LABELS: Record<string, string> = {
  header_image: 'header image',
  show_header_icon: 'publication icon',
  show_header_title: 'publication title',
  show_header_name: 'newsletter name',
  show_post_title_section: 'post title section',
  show_excerpt: 'post excerpt',
  show_feature_image: 'feature image',
  show_byline: 'byline',
  show_view_in_browser: '"View in browser" link',
  title_font_category: 'title font',
  title_font_weight: 'title weight',
  title_alignment: 'title alignment',
  body_font_category: 'body font',
  background_color: 'background colour',
  header_background_color: 'header background colour',
  post_title_color: 'post title colour',
  section_title_color: 'section title colour',
  divider_color: 'divider colour',
  button_color: 'button colour',
  link_color: 'link colour',
  button_corners: 'button corners',
  button_style: 'button style',
  link_style: 'link style',
  image_corners: 'image corners',
  layout: 'card layout',
  card_color: 'card colour',
  card_corners: 'card corners',
  content_width: 'content width',
  line_spacing: 'line spacing',
  divider_style: 'divider style',
  feedback_enabled: 'feedback buttons',
  show_comment_cta: 'comment button',
  show_subscription_details: 'subscription details',
  show_latest_posts: 'latest posts',
  show_share_button: 'share button',
  show_badge: '"Powered by Ghost" badge',
  footer_content: 'custom footer text',
};

const CARD_DARK_SETTINGS: DesignSettings = {
  layout: 'card',
  background_color: '#15171a',
  card_color: '#f6efe2',
  card_corners: 'square',
  content_width: 'medium',
  button_corners: 'square',
  button_style: 'outline',
};

const CARD_DARK_LOOK_FOR = [
  'A cream card on a near-black page. Text, links and buttons follow the card colour, so they are dark, not white.',
  'Square card corners.',
  'Buttons are square outlines, not filled.',
  'A medium content width: wider side margins than 01-default.',
];

export const THEMES: Theme[] = [
  {
    id: 'default',
    file: '01-default.html',
    title: 'Default',
    summary: 'A newsletter exactly as Ghost creates it. Nothing changed.',
    memberStatus: 'paid',
    settings: {},
    lookFor: [
      'This is the baseline. Compare the other files with it.',
      'White background, sans-serif text, centred bold title, thin dividers.',
      'Publication icon, publication title and newsletter name in the header; byline, feature image and "View in browser" are shown.',
      'Rounded, filled buttons in the accent colour; underlined links.',
    ],
  },
  {
    id: 'bare',
    file: '02-bare.html',
    title: 'Bare',
    summary: 'Everything that can be switched off is off.',
    memberStatus: 'paid',
    settings: {
      show_header_icon: false,
      show_header_title: false,
      show_header_name: false,
      show_post_title_section: false,
      show_excerpt: false,
      show_byline: false,
      show_feature_image: false,
      show_view_in_browser: false,
      show_badge: false,
      feedback_enabled: false,
      show_comment_cta: false,
      show_subscription_details: false,
      show_latest_posts: false,
      show_share_button: false,
    },
    lookFor: [
      'The email starts straight with the post content: no header, no title, no byline, no feature image, no "View in browser".',
      'No empty gaps or stray lines where the hidden parts would be.',
      'The footer has only the unsubscribe line: no buttons, latest posts or "Powered by Ghost" badge.',
    ],
  },
  {
    id: 'full',
    file: '03-full.html',
    title: 'Full',
    summary: 'Every optional part switched on, with a coloured header.',
    memberStatus: 'paid',
    settings: {
      header_image: PUBLIC_IMAGES.headerImage,
      show_excerpt: true,
      header_background_color: '#1f3a5f',
      section_title_color: 'accent',
      title_alignment: 'left',
      title_font_weight: 'semibold',
      feedback_enabled: true,
      show_comment_cta: true,
      show_subscription_details: true,
      show_latest_posts: true,
      show_share_button: true,
      footer_content:
        '<p>This is custom footer text set on the newsletter. It can hold <a href="https://ghost.org">a link</a>.</p>',
    },
    lookFor: [
      'A header image at the top, then the icon, publication title and newsletter name.',
      'The header area has a dark blue background with white text on it.',
      'The post title is left-aligned and semibold, with the excerpt under it.',
      'At the end: feedback buttons (like and dislike), a comment button and a share button in one row.',
      'Latest posts with thumbnails, subscription details, and the custom footer text with a link.',
    ],
  },
  {
    id: 'card-light',
    file: '04-card-light.html',
    title: 'Card, light',
    summary: 'The card layout: a white card on a light grey page.',
    memberStatus: 'paid',
    settings: {
      layout: 'card',
      background_color: '#eef0f3',
      card_color: '#ffffff',
      card_corners: 'rounded',
      content_width: 'narrow',
      line_spacing: 'loose',
      image_corners: 'rounded',
      button_corners: 'pill',
    },
    lookFor: [
      'A white card with rounded corners sitting on a light grey page, with grey space around it.',
      'A narrow content width: wide side margins inside the card.',
      'Loose line spacing: more space between lines than 01-default.',
      'Images have rounded corners; buttons are pill-shaped.',
      'On phones the card fills the width and its corners are square. That is intended.',
    ],
  },
  {
    id: 'card-dark',
    file: '05-card-dark.html',
    title: 'Card, dark page',
    summary: 'The card layout with a coloured card on a dark page.',
    memberStatus: 'paid',
    settings: CARD_DARK_SETTINGS,
    lookFor: CARD_DARK_LOOK_FOR,
  },
  {
    id: 'dark-flat',
    file: '06-dark-flat.html',
    title: 'Dark',
    summary: 'A dark background with custom colours for every coloured part.',
    memberStatus: 'paid',
    settings: {
      background_color: '#101820',
      post_title_color: '#f5c451',
      section_title_color: '#7fd1c7',
      divider_color: '#3d5a6c',
      link_color: '#7fb6ff',
      button_color: '#e8755a',
      link_style: 'bold',
      title_font_weight: 'normal',
    },
    lookFor: [
      'A dark background with light text.',
      'Yellow post title in a normal (not bold) weight.',
      'Teal section titles, blue-grey dividers, blue bold links and coral buttons.',
      'Nothing stays black-on-dark or white-on-white.',
    ],
  },
  {
    id: 'serif',
    file: '07-serif.html',
    title: 'Serif',
    summary: 'Serif type, dotted dividers and links without underline.',
    memberStatus: 'paid',
    settings: {
      title_font_category: 'serif',
      body_font_category: 'serif',
      title_font_weight: 'medium',
      post_title_color: 'accent',
      divider_style: 'dots',
      divider_color: 'accent',
      link_style: 'regular',
    },
    lookFor: [
      'Serif fonts for the title and the body text.',
      'A medium-weight title in the accent colour.',
      'Dividers inside the post are a row of dots in the accent colour.',
      'Links are coloured but not underlined.',
    ],
  },
  {
    id: 'mono',
    file: '08-mono.html',
    title: 'Mono',
    summary: 'Monospace type, tight spacing and short dividers.',
    memberStatus: 'paid',
    settings: {
      title_font_category: 'mono',
      body_font_category: 'mono',
      line_spacing: 'tight',
      divider_style: 'short',
      content_width: 'medium',
      button_color: null,
      link_color: null,
    },
    lookFor: [
      'Monospace fonts for the title and the body text.',
      'Tight line spacing: less space between lines than 01-default.',
      'Dividers inside the post are short centred lines.',
      'Buttons and links use the text colour (black) instead of the accent colour.',
    ],
  },
  {
    id: 'card-dark-free',
    file: '09-card-dark-free.html',
    title: 'Card, dark page, free member',
    summary:
      'The same settings as 05-card-dark, sent to a free member: the post stops at the paywall.',
    memberStatus: 'free',
    settings: CARD_DARK_SETTINGS,
    lookFor: [
      'The post stops part way through, followed by the upgrade prompt and its button.',
      'The upgrade prompt sits inside the card and follows the card colours.',
      ...CARD_DARK_LOOK_FOR.slice(1),
    ],
  },
  {
    id: 'short-footer',
    file: '10-short-footer.html',
    title: 'Short post, full footer',
    summary:
      'A post of a few lines with every footer part switched on, so the footer is easy to check without scrolling.',
    memberStatus: 'paid',
    shortPost: true,
    settings: {
      feedback_enabled: true,
      show_comment_cta: true,
      show_subscription_details: true,
      show_latest_posts: true,
      show_share_button: true,
      show_badge: true,
      footer_content:
        '<p>This is custom footer text set on the newsletter. It can hold <a href="https://ghost.org">a link</a>.</p>',
    },
    lookFor: [
      'The post is only three short paragraphs, so the end of the email comes straight after the header.',
      'Feedback buttons (like and dislike), a comment button and a share button in one row, evenly spaced.',
      'Latest posts with thumbnails, then subscription details, each clearly separated from the part above.',
      'The custom footer text with a link, the unsubscribe line and the "Powered by Ghost" badge, centred and in that order.',
      'The spacing between the footer parts looks even, and nothing touches the edges on a phone.',
    ],
  },
  {
    id: 'current-default',
    file: '11-current-default.html',
    title: 'Current default newsletter',
    summary:
      "The site's default newsletter, exactly as it is set up at the moment the kit was made.",
    memberStatus: 'paid',
    settings: {},
    siteDefault: true,
    lookFor: [
      "This is the site's real setup, so check that it looks right as a whole rather than one option at a time.",
      'It is not part of the every-option coverage: the other files cover each option.',
      'Images uploaded to the site, such as a header image or the publication icon, show as sample pictures.',
    ],
  },
];

// The themes with fixed settings, which between them use every design option.
export const COVERAGE_THEMES = THEMES.filter((theme) => !theme.siteDefault);

// Accepted quirks that look wrong but are known and fine.
export const KNOWN_QUIRKS = [
  'Outlook on Windows: card corners are square (04, 05, 09).',
  'Outlook on Windows: the dots in dotted dividers are square, not round (07).',
  'Outlook on Windows: short dividers have square ends (08).',
];

// The email clients to check, with dark mode where it matters most.
export const CLIENTS = [
  'Gmail (web, iOS and Android)',
  'Apple Mail (macOS)',
  'iOS Mail (iPhone)',
  'Outlook (Windows, Mac and web)',
  'Yahoo Mail',
  'Gmail in dark mode',
  'Outlook in dark mode',
];

export function findTheme(id: string): Theme | undefined {
  return THEMES.find((theme) => theme.id === id);
}

// The full set of settings a theme puts on the test newsletter.
export function themeSettings(theme: Theme): DesignSettings {
  return { ...DEFAULT_SETTINGS, ...theme.settings };
}
