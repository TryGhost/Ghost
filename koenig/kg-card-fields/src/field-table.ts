import { replacementStrings } from './behaviours.js';
import { BASIC_NODES, CTA_TEXT_NODES, MINIMAL_NODES } from './node-sets.js';
import type { CardFieldDefinition, CardFieldDefinitions } from './card-fields.js';

// A caption: one paragraph of text and links
const CAPTION: CardFieldDefinition = { nodes: MINIMAL_NODES, html: {}, singleParagraph: true };

// One paragraph of text, saved without its <p>
const HEADING_TEXT: CardFieldDefinition = {
  nodes: MINIMAL_NODES,
  html: { firstChildInnerContent: true, allowBr: true },
  singleParagraph: true,
};

// The fields of every card that has them, by the card's node type. It is the
// one statement of what is stored in each field, which the editor and the
// server both build their card classes from. What a field does while it is
// edited (Enter, toolbar buttons) is the editor's to add.
export const CARD_FIELDS = {
  bookmark: { caption: CAPTION },
  'call-to-action': {
    sponsorLabel: {
      nodes: BASIC_NODES,
      html: { allowBr: false },
      singleParagraph: true,
      defaultHtml: '<p><span style="white-space: pre-wrap;">SPONSORED</span></p>',
    },
    textValue: {
      nodes: CTA_TEXT_NODES,
      html: { allowBr: true },
      behaviours: [replacementStrings],
    },
  },
  callout: {
    calloutText: { nodes: MINIMAL_NODES, html: { allowBr: true }, singleParagraph: true },
  },
  codeblock: { caption: CAPTION },
  email: {
    html: {
      nodes: BASIC_NODES,
      html: { removeCodeWrappers: false, allowBr: true },
      defaultHtml: '<p>Hey <code>{first_name, "there"}</code>,</p>',
      behaviours: [replacementStrings],
    },
  },
  'email-cta': {
    html: {
      nodes: BASIC_NODES,
      html: { removeCodeWrappers: true, allowBr: true },
      behaviours: [replacementStrings],
    },
  },
  embed: { caption: CAPTION },
  gallery: { caption: CAPTION },
  header: { header: HEADING_TEXT, subheader: HEADING_TEXT },
  // an image saves its caption without the <p>; the other captions keep it
  image: { caption: { ...CAPTION, html: { firstChildInnerContent: true } } },
  product: {
    productTitle: HEADING_TEXT,
    productDescription: { nodes: BASIC_NODES, html: { allowBr: true } },
  },
  signup: { header: HEADING_TEXT, subheader: HEADING_TEXT, disclaimer: HEADING_TEXT },
  toggle: {
    heading: HEADING_TEXT,
    content: { nodes: BASIC_NODES, html: { allowBr: true } },
  },
  video: { caption: CAPTION },
} satisfies Record<string, CardFieldDefinitions>;
