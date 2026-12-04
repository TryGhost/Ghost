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
        difference: 'Fails in some runs in Koenig. The edit sometimes lands where the caret was before the last keyboard move.',
        initialCheck: 'likely-koenig-bug',
        evidence: 'Possibly the stale-selection bug Lexical fixed in 0.50.0, hit more often because Koenig does more work per update. Not investigated yet. Koenig passes 4 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 3 of 3.',
        flaky: true
    },
    'Lists CopyAndPaste › Copy and paste two paragraphs into list on an existing item': {
        difference: 'Fails in some runs in Koenig. The edit sometimes lands where the caret was before the last keyboard move.',
        initialCheck: 'likely-koenig-bug',
        evidence: 'Possibly the stale-selection bug Lexical fixed in 0.50.0, hit more often because Koenig does more work per update. Not investigated yet. Koenig passes 3 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 3 of 3.',
        flaky: true
    }
} satisfies Expectations;
