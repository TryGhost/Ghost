import type {Expectations} from '../../adapter/expectations.ts';

export default {
    'HorizontalRule › Can create a horizontal rule and move selection around it': {
        difference: 'Uses the playground action "selectFromInsertDropdown", which the adapter can\'t reproduce: Koenig has no equivalent.',
        initialCheck: 'not-applicable'
    },
    'HorizontalRule › Will add a horizontal rule at the end of a current TextNode and move selection to the new ParagraphNode.': {
        difference: 'Uses the playground action "selectFromInsertDropdown", which the adapter can\'t reproduce: Koenig has no equivalent.',
        initialCheck: 'not-applicable'
    },
    'HorizontalRule › Will add a horizontal rule and split a TextNode across 2 paragraphs if the carat is in the middle of the TextNode, moving selection to the start of the new ParagraphNode.': {
        difference: 'Uses the playground action "selectFromInsertDropdown", which the adapter can\'t reproduce: Koenig has no equivalent.',
        initialCheck: 'not-applicable'
    },
    'HorizontalRule › Can copy and paste a horizontal rule': {
        difference: 'Uses the playground action "selectFromInsertDropdown", which the adapter can\'t reproduce: Koenig has no equivalent.',
        initialCheck: 'not-applicable'
    },
    'HorizontalRule › Can delete remove paragraph after a horizontal rule without deleting a horizontal rule': {
        difference: 'Uses the playground action "selectFromInsertDropdown", which the adapter can\'t reproduce: Koenig has no equivalent.',
        initialCheck: 'not-applicable'
    }
} satisfies Expectations;
