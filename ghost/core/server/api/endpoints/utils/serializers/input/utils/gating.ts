// labs is untyped JavaScript
const labs = require('../../../../../../../shared/labs') as { isSet(flag: string): boolean };

// Text fields derived from a post's html. Gated blocks and the paywall marker
// only exist in the html, so the output gating can only strip paid text from
// these fields when the html was fetched alongside them.
const HTML_DERIVED_FIELDS = ['plaintext', 'excerpt'];

interface GatingFrame {
  options: { columns?: unknown };
  forcedGatingHtml?: boolean;
  gatedLexicalRequested?: boolean;
}

/**
 * Content API only. When a `?fields=` list asks for html-derived text without
 * the html, select the html as well so the output mapper can gate the text.
 * Gated Lexical needs it too, to tell a paywalled preview from no access.
 * The forced column is recorded on the frame for the mapper to strip from the
 * response once gating has run.
 */
export const forceGatingHtmlColumn = (frame: GatingFrame): void => {
  const columns = frame.options.columns;

  if (!Array.isArray(columns) || columns.includes('html')) {
    return;
  }

  if (
    !frame.gatedLexicalRequested &&
    !columns.some((column) => HTML_DERIVED_FIELDS.includes(column))
  ) {
    return;
  }

  columns.push('html');
  frame.forcedGatingHtml = true;
};

interface TiersGatingFrame {
  options: { withRelated?: string[]; context?: { member?: unknown } };
  forcedGatingTiers?: boolean;
}

/**
 * Content API only, under `contentApiMemberReads`. A member's access to a
 * tier-restricted post depends on the post's tiers, so load them for the output
 * gating whenever a member reads. The mapper strips them again unless the
 * request asked for them.
 */
export const forceGatingTiersRelation = (frame: TiersGatingFrame): void => {
  if (!labs.isSet('contentApiMemberReads') || !frame.options.context?.member) {
    return;
  }

  const requested = frame.options.withRelated ?? [];
  if (requested.includes('tiers')) {
    return;
  }

  frame.options.withRelated = [...requested, 'tiers'];
  frame.forcedGatingTiers = true;
};
