/* Site custom-font files for the settings font pickers. The matching font-*
   utilities come from src/index.css.

   The stylesheets are added as <link> elements at runtime rather than imported
   as CSS. An imported stylesheet becomes a dependency of the settings chunk, so
   a slow or failed request to the font host would delay or fail the chunk and
   leave Settings unable to load. Fonts are decoration: without them the pickers
   fall back to the default font.

   Inter is left out: Admin bundles it under the same family name, and a second
   Inter would replace Admin's own UI font with a network fetch. */
const FONT_HOST = 'https://fonts.bunny.net/css';

const FONT_FAMILIES = [
  'cardo:400,700',
  'manrope:300,500,700',
  'merriweather:300,700',
  'nunito:400,600,700',
  'old-standard-tt:400,700',
  'prata:400',
  'roboto:400,500,700',
  'rufina:400,500,700',
  'tenor-sans:400',
  'space-grotesk:700',
  'chakra-petch:400',
  'noto-sans:400,700',
  'poppins:400,700',
  'fira-sans:400,700',
  'noto-serif:400,700',
  'lora:400,700',
  'ibm-plex-serif:400,700',
  'space-mono:400,700',
  'fira-mono:400,700',
  'jetbrains-mono:400,700',
];

const LINK_ATTRIBUTE = 'data-settings-custom-font';

export const loadCustomFonts = (doc: Document = document): void => {
  if (doc.head.querySelector(`link[${LINK_ATTRIBUTE}]`)) {
    return;
  }

  for (const family of FONT_FAMILIES) {
    const link = doc.createElement('link');
    link.rel = 'stylesheet';
    link.href = `${FONT_HOST}?family=${family}`;
    link.setAttribute(LINK_ATTRIBUTE, '');
    doc.head.appendChild(link);
  }
};
