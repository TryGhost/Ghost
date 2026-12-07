import {
  CLIENTS,
  DEFAULT_SETTINGS,
  KNOWN_QUIRKS,
  SETTING_LABELS,
  THEMES,
  type DesignSettings,
  type SettingValue,
  type Theme,
} from './themes.ts';

function describeValue(value: SettingValue): string {
  if (value === true) {
    return 'on';
  }
  if (value === false) {
    return 'off';
  }
  if (value === null) {
    return 'automatic';
  }
  if (/^https?:\/\//.test(value)) {
    return 'set';
  }
  if (value.startsWith('<')) {
    return 'set';
  }
  return value.replaceAll('_', '-');
}

// How settings differ from a new newsletter's, in plain words, such as "card layout: card".
export function describeSettings(settings: DesignSettings): string[] {
  return Object.entries(settings)
    .filter(([key, value]) => key in DEFAULT_SETTINGS && DEFAULT_SETTINGS[key] !== value)
    .map(([key, value]) => `${SETTING_LABELS[key] ?? key}: ${describeValue(value)}`);
}

// The site's default newsletter as it was when the kit was made.
export type SiteDefaultNewsletter = { name: string; settings: DesignSettings };

export function buildGuide(
  themes: Theme[] = THEMES,
  siteDefault?: SiteDefaultNewsletter,
  goldenPost = false,
): string {
  const coverage = themes.filter((theme) => !theme.siteDefault);
  const lines = [
    '# Email test kit',
    '',
    `${themes.length} versions of a newsletter email, each with different design settings.`,
    `Together the first ${coverage.length} use every newsletter design option, so a problem in any`,
    'email client shows up in at least one of them.',
    ...(coverage.length < themes.length
      ? ["The last one shows the site's default newsletter as it is set up now."]
      : []),
    ...(goldenPost
      ? [
          '',
          'This kit was made with the golden post: every card with very little text, so the whole',
          'email fits in an inbox preview. Line spacing, fonts and link styles have little text to',
          'show on; make the kit without `--golden-post` to check those.',
        ]
      : []),
    '',
    '## How to use it',
    '',
    '1. Upload the HTML files to Parcel (or another email testing service).',
    '2. For each file, look at it in the clients below.',
    '3. Compare each file with 01-default, and check the points listed for it.',
    '4. Ignore the known quirks at the end of this guide.',
    '',
    '## Clients to check',
    '',
    ...CLIENTS.map((client) => `- ${client}`),
    '',
    '## The files',
    '',
  ];

  for (const theme of themes) {
    const changes = describeSettings(
      theme.siteDefault ? (siteDefault?.settings ?? {}) : theme.settings,
    );
    lines.push(`### ${theme.file}: ${theme.title}`, '', theme.summary, '');
    if (theme.siteDefault && siteDefault) {
      lines.push(`Newsletter: **${siteDefault.name}**`, '');
    }
    lines.push(
      theme.memberStatus === 'free'
        ? 'Shown to a **free** member.'
        : 'Shown to a **paid** member, so the whole post is visible.',
      '',
    );
    if (theme.shortPost) {
      lines.push('Uses a post of three short paragraphs instead of the long one.', '');
    }
    if (changes.length > 0) {
      lines.push('Settings changed from a new newsletter:', '');
      lines.push(...changes.map((change) => `- ${change}`), '');
    } else {
      lines.push('No settings changed.', '');
    }
    lines.push('What to look at:', '');
    lines.push(...theme.lookFor.map((point) => `- ${point}`), '');
  }

  lines.push(
    '## Known quirks to ignore',
    '',
    ...KNOWN_QUIRKS.map((quirk) => `- ${quirk}`),
    '- The comment button only appears when comments are switched on for the site.',
    '- The publication icon only appears when the site has one.',
    '- Images are fixed sample pictures, not the ones on your site.',
    '',
  );
  return lines.join('\n');
}
