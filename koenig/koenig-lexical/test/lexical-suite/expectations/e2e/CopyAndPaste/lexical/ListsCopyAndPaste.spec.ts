import type {Expectations} from '../../../../adapter/expectations.ts';

export default {
    'Lists CopyAndPaste › Copy and paste of partial list items into an empty editor': {
        difference: 'Fails in Lexical 0.17.1 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 0 of 3 runs; Lexical\'s own 0.17.1 playground in Chrome 158 passes 2 of 3.',
        flaky: true
    },
    'Lists CopyAndPaste › Copy and paste of partial list items into the list': {
        difference: 'Fails in Lexical 0.17.1 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 2 of 3 runs; Lexical\'s own 0.17.1 playground in Chrome 158 passes 1 of 3.',
        flaky: true
    },
    'Lists CopyAndPaste › Copy list items and paste into list': {
        difference: 'Fails in Lexical 0.17.1 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 0 of 3 runs; Lexical\'s own 0.17.1 playground in Chrome 158 passes 1 of 3.',
        flaky: true
    },
    'Lists CopyAndPaste › Copy and paste of list items and paste back into list on an existing item': {
        difference: 'Fails in Lexical 0.17.1 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 2 of 3 runs; Lexical\'s own 0.17.1 playground in Chrome 158 passes 2 of 3.',
        flaky: true
    },
    'Lists CopyAndPaste › Copy and paste two paragraphs into list on an existing item': {
        difference: 'Under load, the pasted paragraphs sometimes go where the caret was before the last caret move.',
        initialCheck: 'likely-koenig-bug',
        evidence: 'Lexical\'s own 0.17.1 playground passed 13 of 13 runs, so this is no longer confirmed as a Lexical failure. Koenig passed 3 of 4 runs alone and 2 of 3 in the full suite; the failing runs leave "four" unchanged, the same stale-selection symptom as the lexical-bug tests.',
        flaky: true
    },
    'Lists CopyAndPaste › Copy list items and paste back into list': {
        difference: 'In about half of full suite runs, Backspace deletes only part of the selected list items, leaving "r" from "four".',
        initialCheck: 'likely-koenig-bug',
        evidence: 'Lexical hasn\'t read the last caret move (moveToLineEnd) when Backspace is pressed, the same stale-selection symptom as the lexical-bug tests. At 0.17.1 the test fails in 4 of 7 full suite runs and passes 10 of 10 alone; Lexical\'s own 0.17.1 playground in Chrome 158 passes 13 of 13. With the same specs on Lexical 0.14.5, Koenig passes 3 of 3 full suite runs, so this may be a regression; cause not found.',
        flaky: true
    }
} satisfies Expectations;
