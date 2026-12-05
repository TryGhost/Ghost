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
    'Selection › Can delete sibling elements forward': {
        difference: 'Fails in Lexical 0.29.0 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 0 of 3 runs; Lexical\'s own 0.29.0 playground in Chrome 158 passes 0 of 3.',
        flaky: true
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
    'Selection › toggle format at the start of paragraph to a different format persists the format': {
        difference: 'Line2 is bold without italic, and Line3 is typed italic at the end of Line2 instead of plain in the empty paragraph above.',
        initialCheck: 'likely-koenig-bug',
        evidence: 'Lexical\'s own playground passes it from 0.25.0, and Koenig fails it nearly every time at 0.22.0 and 0.25.0, so it is no longer a Lexical failure. At 0.25.0: Koenig passes 0 of 3 runs and 0 of 10 alone, but passed once in a full acceptance run; Lexical\'s own 0.25.0 playground in Chrome 158 passes 3 of 3. At 0.29.0: Koenig passes 0 of 3 runs; Lexical\'s own 0.29.0 playground in Chrome 158 passes 1 of 3.',
        flaky: true
    },
    'Selection › formatting is persisted after deleting all nodes from the paragraph node': {
        difference: 'Fails in Lexical 0.29.0 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 0 of 3 runs; Lexical\'s own 0.29.0 playground in Chrome 158 passes 0 of 3.',
        flaky: true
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
    'Selection › can delete text by line forwards with opt+CMD+delete': {
        difference: 'The second Cmd+Delete deletes the text of the paragraph after "Two" instead of joining it to "Two".',
        initialCheck: 'harness',
        evidence: 'The test moves the caret up two lines and presses Cmd+Delete straight away, before Chrome reports the second move, so Lexical still has the caret in the empty paragraph below "Two". Deleting the line forward there removes the empty paragraph and leaves the caret at the start of the next one, which the second Cmd+Delete empties: the result is what Koenig gives with the caret one line lower. New in Lexical 0.29.0. Koenig passes 0 of 3 runs; Lexical\'s own 0.29.0 playground in Chrome 158 passes 2 of 3. Alone: Koenig passes 9 of 10.',
        flaky: true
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
    }
} satisfies Expectations;
