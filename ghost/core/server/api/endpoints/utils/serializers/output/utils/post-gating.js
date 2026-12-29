const membersService = require('../../../../../../services/members');
const htmlToPlaintext = require('@tryghost/html-to-plaintext');
const {
  utils: { visibility: cardVisibility },
} = require('@tryghost/kg-default-nodes');
const lexicalLib = require('../../../../../../lib/lexical');

const { PERMIT_ACCESS } = membersService.contentGating;

const PAYWALL_MARKER = '<!--members-only-->';
// Never part of the web article: the paywall is a marker, email cards render only
// in emails, and at-links are the editor's temporary link search
const OMITTED_NODE_TYPES = ['paywall', 'email', 'email-cta', 'at-link', 'at-link-search'];
// Card parts the web leaves out while their toggle is off: the toggle, then its fields
const TOGGLED_CARD_FIELDS = {
  'call-to-action': [
    ['showButton', ['buttonText', 'buttonUrl']],
    ['hasSponsorLabel', ['sponsorLabel']],
  ],
  header: [['buttonEnabled', ['buttonText', 'buttonUrl']]],
  product: [['productButtonEnabled', ['productButton', 'productUrl']]],
};

// Match the start of a gated block - fast regex as a pre-check before doing full regex+loop
const HAS_GATED_BLOCKS_REGEX = /<!--\s*kg-gated-block:begin/;
// Any gated block comment, which only a block left unstripped still holds
const UNMATCHED_GATED_BLOCK_REGEX = /<!--\s*kg-gated-block:(?:begin|end)/;
// Match gated block comments
// e.g. <!--kg-gated-block:begin nonMember:true memberSegment:"status:free"-->...gated content<!--kg-gated-block:end-->
const GATED_BLOCK_REGEX =
  /<!--kg-gated-block:begin ([^\n]+?)\s*-->([\s\S]*?)<!--kg-gated-block:end-->/g;
// Match the key-value pairs (with optional quotes around the value) in the gated-block:begin comment
const GATED_BLOCK_PARAM_REGEX = /\b(?<key>\w+):["']?(?<value>[^"'\s]+)["']?/g;

const ALLOWED_GATED_BLOCK_PARAMS = {
  nonMember: { type: 'boolean' },
  memberSegment: {
    type: 'string',
    allowedValues: ['', 'status:free,status:-free', 'status:free', 'status:-free'],
  },
};
const ALLOWED_GATED_BLOCK_KEYS = Object.keys(ALLOWED_GATED_BLOCK_PARAMS);

const parseGatedBlockParams = function (paramsString) {
  const params = {};

  const matches = paramsString.matchAll(GATED_BLOCK_PARAM_REGEX);
  for (const match of matches) {
    const key = match.groups.key;
    let value = match.groups.value;

    if (!ALLOWED_GATED_BLOCK_KEYS.includes(key)) {
      continue;
    }

    // Convert "true"/"false" strings to booleans, otherwise keep as string
    if (value === 'true') {
      value = true;
    } else if (value === 'false') {
      value = false;
    }

    if (typeof value !== ALLOWED_GATED_BLOCK_PARAMS[key].type) {
      continue;
    }

    if (
      ALLOWED_GATED_BLOCK_PARAMS[key].allowedValues &&
      !ALLOWED_GATED_BLOCK_PARAMS[key].allowedValues.includes(value)
    ) {
      continue;
    }

    params[key] = value;
  }

  return params;
};

/**
 * @param {string} html - The HTML to strip gated blocks from
 * @param {object} member - The member who's access should be checked
 * @returns {string} HTML with gated blocks stripped
 */
const stripGatedBlocks = function (html, member) {
  return html.replace(GATED_BLOCK_REGEX, (match, params, content) => {
    const gatedBlockParams = module.exports.parseGatedBlockParams(params);
    const checkResult = membersService.contentGating.checkGatedBlockAccess(
      gatedBlockParams,
      member,
    );

    if (checkResult === PERMIT_ACCESS) {
      // return content rather than match to avoid rendering gated block wrapping comments
      return content;
    } else {
      return '';
    }
  });
};

function _updateTextAttrs(attrs) {
  // Text is always derived from the gated html. When gating leaves no html, the
  // plaintext and excerpt computed from the full post must not survive.
  const plaintext = attrs.html ? htmlToPlaintext.excerpt(attrs.html) : '';

  if (attrs.html || attrs.plaintext !== undefined) {
    attrs.plaintext = plaintext;
  }

  if (!attrs.custom_excerpt && attrs.excerpt) {
    attrs.excerpt = plaintext.substring(0, 500);
  }
}

/**
 * Whether a node starts the paid part of a post: a paywall card anywhere in it,
 * or a card holding the html paywall marker, which the html path also cuts at.
 */
function startsPaidContent(node) {
  if (node.type === 'paywall') {
    return true;
  }
  // The web never renders these, so a marker inside them cuts nothing there
  if (OMITTED_NODE_TYPES.includes(node.type)) {
    return false;
  }
  if (Array.isArray(node.children)) {
    return node.children.some(startsPaidContent);
  }
  return JSON.stringify(node).includes(PAYWALL_MARKER);
}

function canSeeCardOnWeb(visibility, member) {
  if (!visibility || typeof visibility !== 'object' || Array.isArray(visibility)) {
    return false;
  }
  try {
    // Unknown segments hide the card, as they do in the html
    const { web } = cardVisibility.getRenderedVisibility(visibility);
    return membersService.contentGating.checkGatedBlockAccess(web, member) === PERMIT_ACCESS;
  } catch {
    return false;
  }
}

// Card fields can hold raw html, which may carry gated blocks of its own
function stripGatedBlocksFromValue(value, member) {
  if (typeof value === 'string') {
    return HAS_GATED_BLOCKS_REGEX.test(value)
      ? module.exports.stripGatedBlocks(value, member)
      : value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => stripGatedBlocksFromValue(item, member));
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, stripGatedBlocksFromValue(item, member)]),
    );
  }
  return value;
}

function gateNodes(nodes, member) {
  return nodes.flatMap((node) => {
    if (OMITTED_NODE_TYPES.includes(node.type)) {
      return [];
    }
    if (Object.hasOwn(node, 'visibility') && !canSeeCardOnWeb(node.visibility, member)) {
      return [];
    }

    const { children, ...fields } = node;
    for (const [toggle, toggledFields] of TOGGLED_CARD_FIELDS[node.type] ?? []) {
      if (!fields[toggle]) {
        toggledFields.forEach((field) => (fields[field] = ''));
      }
    }
    const gated = stripGatedBlocksFromValue(fields, member);
    if (Array.isArray(children)) {
      gated.children = gateNodes(children, member);
    }
    return [gated];
  });
}

/**
 * A post's Lexical as this reader may see it on the web, or null when they may
 * see none of it. The document is first re-serialised by Ghost's own nodes, so
 * undeclared fields never reach the reader, and a document with a node Ghost
 * can't load is not returned at all. A `preview` keeps what comes before the
 * paywall; cards are kept only for the audiences their web visibility names.
 *
 * @param {string|null|undefined} lexical
 * @param {object|null} member
 * @param {'full'|'preview'|'none'} contentAccess - decided from the html, as the theme does
 * @returns {string|null}
 */
const gateLexical = function (lexical, member, contentAccess) {
  if (!lexical || contentAccess === 'none') {
    return null;
  }

  let document;
  try {
    document = lexicalLib.lexicalHtmlRenderer.serialize(lexical);
  } catch {
    return null;
  }

  let children = document.root.children;
  if (contentAccess === 'preview') {
    const paywallIndex = children.findIndex(startsPaidContent);
    if (paywallIndex === -1) {
      return null;
    }
    children = children.slice(0, paywallIndex);
  }

  const gated = gateNodes(children, member);
  if (!gated.length) {
    // Lexical can't load a root without children, so an empty body is no body
    return null;
  }
  const result = JSON.stringify({ root: { ...document.root, children: gated } });
  // A gated block left unstripped began in one field and ended in another, as
  // when written by hand across several cards. It can't be gated per field,
  // so the document is withheld.
  return UNMATCHED_GATED_BLOCK_REGEX.test(result) ? null : result;
};

// @TODO: reconsider the location of this - it's part of members and adds a property to the API
const forPost = (attrs, frame) => {
  // CASE: Access always defaults to true, unless members is enabled and the member does not have access
  if (!Object.hasOwn(frame.options, 'columns') || frame.options.columns.includes('access')) {
    attrs.access = true;
  }

  const memberHasAccess = membersService.contentGating.checkPostAccess(
    attrs,
    frame.original.context.member,
  );

  // Under contentApiMemberReads, a reader who asks for Lexical learns how much
  // of the post they can read, and gets the Lexical gated for them on reads
  if (frame.gatedLexicalRequested) {
    attrs.content_access = memberHasAccess
      ? 'full'
      : (attrs.html || '').includes(PAYWALL_MARKER)
        ? 'preview'
        : 'none';

    if (Object.hasOwn(attrs, 'lexical')) {
      attrs.lexical = gateLexical(
        attrs.lexical,
        frame.original.context.member,
        attrs.content_access,
      );
    }
  }

  if (!memberHasAccess) {
    const paywallIndex = (attrs.html || '').indexOf(PAYWALL_MARKER);

    if (paywallIndex !== -1) {
      attrs.html = attrs.html.slice(0, paywallIndex);
      _updateTextAttrs(attrs);
    } else {
      ['plaintext', 'html', 'excerpt'].forEach((field) => {
        if (attrs[field] !== undefined) {
          attrs[field] = '';
        }
      });
    }
  }

  const hasGatedBlocks = HAS_GATED_BLOCKS_REGEX.test(attrs.html);
  if (hasGatedBlocks) {
    attrs.html = module.exports.stripGatedBlocks(attrs.html, frame.original.context.member);
    _updateTextAttrs(attrs);
  }

  // Replace member UUID placeholder for Transistor embeds (URL-encoded {uuid})
  const member = frame.original.context.member;
  if (member && member.uuid && attrs.html) {
    attrs.html = attrs.html.replace(/%7Buuid%7D/gi, member.uuid);
  }

  if (!Object.hasOwn(frame.options, 'columns') || frame.options.columns.includes('access')) {
    attrs.access = memberHasAccess;
  }

  return attrs;
};

module.exports = {
  parseGatedBlockParams,
  stripGatedBlocks,
  gateLexical,
  forPost,
};
