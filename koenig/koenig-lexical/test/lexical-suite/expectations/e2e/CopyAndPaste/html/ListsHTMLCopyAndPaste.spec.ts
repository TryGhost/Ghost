import type {Expectations} from '../../../../adapter/expectations.ts';

export default {
    'HTML Lists CopyAndPaste › Copy + paste a list element': {
        difference: 'Uses the playground action "selectFromAlignDropdown", which the adapter can\'t reproduce: Koenig has no equivalent.',
        initialCheck: 'not-applicable'
    },
    'HTML Lists CopyAndPaste › Copy + paste (Nested List - directly nested ul)': {
        difference: 'Uses the playground action "selectFromAlignDropdown", which the adapter can\'t reproduce: Koenig has no equivalent.',
        initialCheck: 'not-applicable'
    },
    'HTML Lists CopyAndPaste › Copy + paste (Nested List - li with non-list content plus ul child)': {
        difference: 'Uses the playground action "selectFromAlignDropdown", which the adapter can\'t reproduce: Koenig has no equivalent.',
        initialCheck: 'not-applicable'
    },
    'HTML Lists CopyAndPaste › Paste top level element in the middle of list': {
        difference: 'The pasted <hr> becomes Koenig\'s divider card, whose DOM wraps the hr.',
        initialCheck: 'likely-intentional',
        evidence: 'Koenig passes 0 of 3 runs; Lexical\'s own 0.29.0 playground in Chrome 158 passes 0 of 3. At 0.38.2: Lexical\'s playground passes it, so it is no longer a Lexical failure. Koenig\'s HorizontalRuleNode is a card (kg-default-nodes). Koenig passes 0 of 3 runs; Lexical\'s own 0.38.2 playground in Chrome 158 passes 3 of 3.'
    },
    'HTML Lists CopyAndPaste › Copy + paste a list element with right alignment': {
        difference: 'The pasted list items lose their right alignment.',
        initialCheck: 'likely-intentional',
        evidence: 'From 0.45 Lexical imports a list item\'s text-align (facebook/lexical#8460). Koenig\'s default transforms remove alignment from list items, as from paragraphs, headings and quotes (kg-default-transforms). New in Lexical 0.45.0. Koenig passes 0 of 3 runs; Lexical\'s own 0.45.0 playground in Chrome 158 passes 3 of 3.'
    }
} satisfies Expectations;
