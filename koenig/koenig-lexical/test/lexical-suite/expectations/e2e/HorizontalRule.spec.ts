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
    },
    'HorizontalRule › ArrowUp navigates through consecutive decorators': {
        difference: 'ArrowUp from a selected divider card selects the card above at once, so the next ArrowUp leaves the cards.',
        initialCheck: 'likely-intentional',
        evidence: 'Koenig\'s divider is a card, and KoenigBehaviourPlugin selects the previous card on ArrowUp from a selected card (card-behaviour "when selected card is after card"). The playground stops on a caret between the two rules first. New in Lexical 0.47. Koenig passes 0 of 3 runs at 0.49.0; the playground at 0.49.0 wasn\'t run. At 0.51.0 Koenig passes 0 of 3 runs and Lexical\'s own 0.51.0 playground in Chrome 158 passes 3 of 3.'
    },
    'HorizontalRule › Clicking between consecutive block decorators creates selection (#6775)': {
        difference: 'A click between two divider cards selects a card instead of placing a caret.',
        initialCheck: 'likely-intentional',
        evidence: 'Koenig selects the card under a click in the space between cards (card-behaviour "clicking in the space between cards selects the card under it"). New in Lexical 0.49. Koenig passes 0 of 3 runs at 0.49.0; the playground at 0.49.0 wasn\'t run. At 0.51.0 Koenig passes 0 of 3 runs and Lexical\'s own 0.51.0 playground in Chrome 158 passes 3 of 3.'
    },
    'HorizontalRule › ArrowDown from block cursor between shadow root and decorator selects the decorator': {
        difference: 'The test inserts a collapsible.',
        initialCheck: 'not-applicable',
        evidence: 'The adapter throws UnsupportedPlaygroundAction for insertCollapsible. New in Lexical 0.47.'
    },
    'HorizontalRule › Shows block cursor before a horizontal rule preceded by a paragraph': {
        difference: 'Lexical\'s block cursor appears between the paragraph and the divider as expected, but the divider is a card wrapped in a decorator element.',
        initialCheck: 'likely-intentional',
        evidence: 'The adapter maps the insert menu\'s divider to Koenig\'s "---" shortcut, and Koenig\'s divider is a card (HorizontalRuleNode). New in Lexical 0.50 (facebook/lexical#8888). Koenig passes 0 of 3 runs at 0.51.0; Lexical\'s own 0.51.0 playground in Chrome 158 passes 3 of 3.'
    }
} satisfies Expectations;
