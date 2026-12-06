import type {Expectations} from '../../adapter/expectations.ts';

export default {
    'Selection › keeps single active selection for nested editors': {
        difference: 'Uses the playground action "insertSampleImage", which the adapter can\'t reproduce: Koenig has no equivalent.',
        initialCheck: 'not-applicable'
    },
    'Selection › can wrap post-linebreak nodes into new element': {
        difference: 'Uses the playground action "format dropdown .code", which the adapter can\'t reproduce: Koenig has no shortcut for a code block.',
        initialCheck: 'not-applicable'
    },
    'Selection › Can select all with node selection': {
        difference: 'Uses the playground action "insertSampleImage", which the adapter can\'t reproduce: Koenig has no equivalent.',
        initialCheck: 'not-applicable'
    },
    'Selection › Select all from Node selection #4658': {
        difference: 'Uses the playground action "insertYouTubeEmbed", which the adapter can\'t reproduce: Koenig has no equivalent.',
        initialCheck: 'not-applicable'
    },
    'Selection › Select all (DecoratorNode at start) #4670': {
        difference: 'Uses the playground action "insertYouTubeEmbed", which the adapter can\'t reproduce: Koenig has no equivalent.',
        initialCheck: 'not-applicable'
    },
    'Selection › Can use block controls on selections including decorator nodes #5371': {
        difference: 'Koenig\'s divider is a card, so an element wraps the hr.',
        initialCheck: 'likely-intentional',
        evidence: 'Koenig\'s "---" shortcut inserts a HorizontalRuleNode, a card whose DOM wraps the hr. The rest of the result, both paragraphs turned into headings across the card, matches. Koenig passes 0 of 5 runs.'
    },
    'Selection › Can delete table node present at the end #5543': {
        difference: 'The test uses tables, which Koenig doesn\'t have.',
        initialCheck: 'not-applicable',
        evidence: 'The adapter has no Koenig equivalent for insertTable. Koenig passes 0 of 3 runs; Lexical\'s own 0.17.1 playground in Chrome 158 passes 3 of 3.'
    },
    'Selection › Triple-clicking last cell in table should not select entire document': {
        difference: 'The test uses tables, which Koenig doesn\'t have.',
        initialCheck: 'not-applicable',
        evidence: 'The adapter has no Koenig equivalent for insertTable. Koenig passes 0 of 3 runs; Lexical\'s own 0.17.1 playground in Chrome 158 passes 0 of 3.'
    },
    'Selection › shift+arrowdown into a table selects the whole table': {
        difference: 'The test uses tables, which Koenig doesn\'t have.',
        initialCheck: 'not-applicable',
        evidence: 'The adapter has no Koenig equivalent for insertTable. Koenig passes 0 of 3 runs; Lexical\'s own 0.17.1 playground in Chrome 158 passes 1 of 3.'
    },
    'Selection › shift+arrowup into a table selects the whole table': {
        difference: 'The test uses tables, which Koenig doesn\'t have.',
        initialCheck: 'not-applicable',
        evidence: 'The adapter has no Koenig equivalent for insertTable. Koenig passes 0 of 3 runs; Lexical\'s own 0.17.1 playground in Chrome 158 passes 2 of 3.'
    },
    'Selection › shift+arrowdown into a table, when the table is the last node, selects the whole table': {
        difference: 'The test uses tables, which Koenig doesn\'t have.',
        initialCheck: 'not-applicable',
        evidence: 'The adapter has no Koenig equivalent for insertTable. Koenig passes 0 of 3 runs; Lexical\'s own 0.17.1 playground in Chrome 158 passes 0 of 3.'
    },
    'Selection › shift+arrowup into a table, when the table is the first node, selects the whole table': {
        difference: 'The test uses tables, which Koenig doesn\'t have.',
        initialCheck: 'not-applicable',
        evidence: 'The adapter has no Koenig equivalent for insertTable. Koenig passes 0 of 3 runs; Lexical\'s own 0.17.1 playground in Chrome 158 passes 0 of 3.'
    },
    'Selection › shift+arrowdown into a table, when the table is the only node, selects the whole table': {
        difference: 'The test uses tables, which Koenig doesn\'t have.',
        initialCheck: 'not-applicable',
        evidence: 'The adapter has no Koenig equivalent for insertTable. Koenig passes 0 of 3 runs; Lexical\'s own 0.17.1 playground in Chrome 158 passes 3 of 3.'
    },
    'Selection › shift+arrowup into a table, when the table is the only node, selects the whole table': {
        difference: 'The test uses tables, which Koenig doesn\'t have.',
        initialCheck: 'not-applicable',
        evidence: 'The adapter has no Koenig equivalent for insertTable. Koenig passes 0 of 3 runs; Lexical\'s own 0.17.1 playground in Chrome 158 passes 3 of 3.'
    },
    'Selection › Can persist the text style (color) from the paragraph': {
        difference: 'The test sets a text colour, which Koenig doesn\'t support.',
        initialCheck: 'not-applicable',
        evidence: 'The adapter has no Koenig equivalent for the playground\'s colour picker. Koenig passes 0 of 3 runs; Lexical\'s own 0.17.1 playground in Chrome 158 passes 3 of 3.'
    },
    'Selection › can delete line by collapse': {
        difference: 'Uses the playground action "insertCollapsible", which the adapter can\'t reproduce: Koenig has no equivalent.',
        initialCheck: 'not-applicable'
    },
    'Selection › Selecting table cell then dragging to outside of table should select entire table': {
        difference: 'Uses the playground action "insertTable", which the adapter can\'t reproduce: Koenig has no equivalent.',
        initialCheck: 'not-applicable'
    },
    'Selection › shift+arrowdown into a table does not select element after': {
        difference: 'Uses the playground action "insertTable", which the adapter can\'t reproduce: Koenig has no equivalent.',
        initialCheck: 'not-applicable'
    },
    'Selection › shift+arrowup into a table does not select element before': {
        difference: 'Uses the playground action "insertTable", which the adapter can\'t reproduce: Koenig has no equivalent.',
        initialCheck: 'not-applicable'
    },
    'Selection › Can\'t delete forward a Collapsible': {
        difference: 'Uses the playground action "insertCollapsible", which the adapter can\'t reproduce: Koenig has no equivalent.',
        initialCheck: 'not-applicable'
    },
    'Selection › Can\'t delete backward a Collapsible': {
        difference: 'Uses the playground action "insertCollapsible", which the adapter can\'t reproduce: Koenig has no equivalent.',
        initialCheck: 'not-applicable'
    },
    'Selection › Can\'t delete forward a Table': {
        difference: 'Uses the playground action "insertTable", which the adapter can\'t reproduce: Koenig has no equivalent.',
        initialCheck: 'not-applicable'
    },
    'Selection › Can\'t delete backward a Table': {
        difference: 'Uses the playground action "insertTable", which the adapter can\'t reproduce: Koenig has no equivalent.',
        initialCheck: 'not-applicable'
    },
    'Selection › can delete line which ends with element backwards with CMD+delete': {
        difference: 'The pasted image becomes Koenig\'s image card on its own line, so deleting the line leaves the card in place.',
        initialCheck: 'likely-intentional',
        evidence: 'The playground\'s image is an inline node inside the paragraph; Koenig\'s ImageNode is a block card (kg-default-nodes). Renamed from "can delete line which ends with element with CMD+delete" in 0.29.0. Koenig passes 0 of 3 runs; Lexical\'s own 0.29.0 playground in Chrome 158 passes 3 of 3.'
    },
    'Selection › can delete line which starts with element forwards with opt+CMD+delete': {
        difference: 'The pasted image becomes Koenig\'s image card on its own line, so deleting the line leaves the card in place.',
        initialCheck: 'likely-intentional',
        evidence: 'The playground\'s image is an inline node inside the paragraph; Koenig\'s ImageNode is a block card (kg-default-nodes). New in Lexical 0.29.0. Koenig passes 0 of 3 runs; Lexical\'s own 0.29.0 playground in Chrome 158 passes 2 of 3.'
    },
    'Selection › Select previous with RTL (DecoratorNode) #7685': {
        difference: 'The pasted <hr> becomes Koenig\'s divider card, whose DOM wraps the hr.',
        initialCheck: 'likely-intentional',
        evidence: 'Koenig\'s HorizontalRuleNode is a card (kg-default-nodes), and the test fails on its first check, before moving the selection. New in Lexical 0.38.2. Koenig passes 0 of 3 runs; Lexical\'s own 0.38.2 playground in Chrome 158 passes 3 of 3.'
    },
    'Selection › Select next with RTL (DecoratorNode) #7685': {
        difference: 'The pasted <hr> becomes Koenig\'s divider card, whose DOM wraps the hr.',
        initialCheck: 'likely-intentional',
        evidence: 'Koenig\'s HorizontalRuleNode is a card (kg-default-nodes), and the test fails on its first check, before moving the selection. New in Lexical 0.38.2. Koenig passes 0 of 3 runs; Lexical\'s own 0.38.2 playground in Chrome 158 passes 3 of 3.'
    },
    'Selection › Move left from DecoratorNode in RTL #7771': {
        difference: 'Uses the playground action "insertDateTime", which the adapter can\'t reproduce: Koenig has no equivalent.',
        initialCheck: 'not-applicable'
    },
    'Selection › Move right from DecoratorNode in RTL #7771': {
        difference: 'Uses the playground action "insertDateTime", which the adapter can\'t reproduce: Koenig has no equivalent.',
        initialCheck: 'not-applicable'
    },
    'Selection › Move right from last node in RTL #7775': {
        difference: 'Uses the playground action "insertDateTime", which the adapter can\'t reproduce: Koenig has no equivalent.',
        initialCheck: 'not-applicable'
    },
    'Selection › Move left from last node in RTL #7775': {
        difference: 'Uses the playground action "insertDateTime", which the adapter can\'t reproduce: Koenig has no equivalent.',
        initialCheck: 'not-applicable'
    },
    'Selection › programatic update on blurred editor does not kill selection': {
        difference: 'The test focuses the playground toolbar\'s font size input, which Koenig doesn\'t have.',
        initialCheck: 'not-applicable',
        evidence: 'New in Lexical 0.38.2 (facebook/lexical#7941). Koenig passes 0 of 3 runs; Lexical\'s own 0.38.2 playground in Chrome 158 passes 3 of 3.'
    },
    'Selection › Arrow keys navigate into/out of collapsible content in all browsers (#8348)': {
        difference: 'Uses the playground action "insertCollapsible", which the adapter can\'t reproduce: Koenig has no equivalent.',
        initialCheck: 'not-applicable'
    },
    'Selection › Can insert inline element within text and put selection after it': {
        difference: 'The test clicks a playground link.',
        initialCheck: 'not-applicable',
        evidence: 'The adapter throws UnsupportedPlaygroundAction for clicks on the playground\'s own UI. Changed in Lexical 0.49.'
    }
} satisfies Expectations;
