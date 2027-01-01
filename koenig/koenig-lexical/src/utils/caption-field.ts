import MINIMAL_NODES from '../nodes/MinimalNodes';
import type {CardFieldDefinition} from './card-fields';
import type {CleanBasicHtmlOptions} from '@tryghost/kg-clean-basic-html';

// The definition of a card's caption, for withCardFields: one paragraph of
// text and links, which Enter leaves for a new paragraph after the card.
// `html` is how the card cleans the caption's saved HTML.
export function captionField(html: CleanBasicHtmlOptions = {}): CardFieldDefinition {
    return {nodes: MINIMAL_NODES, html, singleParagraph: true, enter: 'leaveCard', caption: true};
}
