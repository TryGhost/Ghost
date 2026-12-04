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
        difference: 'Fails in Lexical 0.25.0 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 0 of 3 runs; Lexical\'s own 0.25.0 playground in Chrome 158 passes 1 of 3.',
        flaky: true
    }
} satisfies Expectations;
