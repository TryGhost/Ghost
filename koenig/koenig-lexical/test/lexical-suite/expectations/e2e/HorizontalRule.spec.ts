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
    'HorizontalRule › Can copy and paste a horizontal rule': {
        difference: 'Uses the playground action "selectFromInsertDropdown", which the adapter can\'t reproduce: Koenig has no equivalent.',
        initialCheck: 'not-applicable'
    },
    'HorizontalRule › Can delete empty paragraph after a horizontal rule without deleting the horizontal rule': {
        difference: 'Typing "---" in the empty first paragraph replaces it with a divider card, so there is no empty paragraph before the divider, and the divider is a card wrapped in a decorator element.',
        initialCheck: 'likely-intentional',
        evidence: 'The adapter maps the insert menu\'s divider to Koenig\'s "---" shortcut, and Koenig\'s divider is a card (HorizontalRuleNode). The test was renamed from "Can delete remove paragraph after a horizontal rule without deleting a horizontal rule" in 0.25.0; the old test was listed as not-applicable. Koenig passes 0 of 3 runs; Lexical\'s own 0.25.0 playground in Chrome 158 passes 3 of 3. Alone: Koenig passes 0 of 10.'
    },
    'HorizontalRule › Will add a horizontal rule and split a TextNode across 2 paragraphs if the caret is in the middle of the TextNode, moving selection to the start of the new ParagraphNode.': {
        difference: 'Uses the playground action "insertHorizontalRule", which the adapter can\'t reproduce: Koenig\'s "---" shortcut needs the caret in an empty paragraph or at the end of one.',
        initialCheck: 'not-applicable'
    },
    'HorizontalRule › Will add a horizontal rule and split a TextNode across 2 ListItemNode if the caret is in the middle of the TextNode, moving selection to the start of the new ParagraphNode': {
        difference: 'Uses the playground action "insertHorizontalRule", which the adapter can\'t reproduce: Koenig\'s "---" shortcut needs the caret in an empty paragraph or at the end of one.',
        initialCheck: 'not-applicable'
    },
    'HorizontalRule › Will add a horizontal rule and split a TextNode across 2 ListItemNode if the caret is in an empty ListItemNode, moving selection to the start of the new ListItemNode (#6849)': {
        difference: 'Uses the playground action "insertHorizontalRule", which the adapter can\'t reproduce: Koenig\'s "---" shortcut needs the caret in an empty paragraph or at the end of one.',
        initialCheck: 'not-applicable'
    }
} satisfies Expectations;
