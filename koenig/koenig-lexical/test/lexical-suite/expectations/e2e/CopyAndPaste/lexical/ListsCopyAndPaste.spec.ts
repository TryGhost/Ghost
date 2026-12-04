import type {Expectations} from '../../../../adapter/expectations.ts';

export default {
    'Lists CopyAndPaste › Copy and paste of partial list items into an empty editor': {
        difference: 'Fails in Lexical 0.13.1 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 1 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 1 of 3.',
        flaky: true
    },
    'Lists CopyAndPaste › Copy and paste of partial list items into the list': {
        difference: 'Fails in Lexical 0.13.1 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 0 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 2 of 3.',
        flaky: true
    },
    'Lists CopyAndPaste › Copy list items and paste into list': {
        difference: 'Fails in Lexical 0.13.1 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 0 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 0 of 3.',
        flaky: true
    },
    'Lists CopyAndPaste › Copy and paste of list items and paste back into list on an existing item': {
        difference: 'Fails in Lexical 0.13.1 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Fails in Lexical\'s own 0.13.1 playground too: 19 of 20 runs pass there in Chrome 158, 19 of 20 in Koenig.',
        flaky: true
    },
    'Lists CopyAndPaste › Copy and paste two paragraphs into list on an existing item': {
        difference: 'Fails in Lexical 0.13.1 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Fails in Lexical\'s own 0.13.1 playground too: 11 of 20 runs pass there in Chrome 158, 5 of 20 in Koenig.',
        flaky: true
    }
} satisfies Expectations;
