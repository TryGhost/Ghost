import type {Expectations} from '../../adapter/expectations.ts';

export default {
    'TextEntry › Can type \'Hello\' as a header and insert a paragraph before': {
        difference: 'Fails in Lexical 0.13.1 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 3 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 2 of 3.',
        flaky: true
    },
    'TextEntry › Can insert a paragraph between two text nodes': {
        difference: 'Fails in Lexical 0.13.1 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 0 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 1 of 3.',
        flaky: true
    },
    'TextEntry › Paragraphed text entry and selection': {
        difference: 'Typing ":)" stays as text. The playground turns it into an emoji.',
        initialCheck: 'not-applicable',
        evidence: 'The playground\'s EmojisPlugin does the conversion; Koenig has no emoticon replacement. Koenig passes 0 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 3 of 3.'
    },
    'TextEntry › Can select and delete a word': {
        difference: 'Fails in Lexical 0.13.1 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 1 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 1 of 3.',
        flaky: true
    },
    'TextEntry › Mix of paragraphs and break points': {
        difference: 'Fails in Lexical 0.13.1 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 1 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 1 of 3.',
        flaky: true
    },
    'TextEntry › Empty paragraph and new line node selection': {
        difference: 'Fails in some runs in Koenig. The edit sometimes lands where the caret was before the last keyboard move.',
        initialCheck: 'likely-koenig-bug',
        evidence: 'Possibly the stale-selection bug Lexical fixed in 0.50.0, hit more often because Koenig does more work per update. Not investigated yet. Koenig passes 2 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 3 of 3.',
        flaky: true
    }
} satisfies Expectations;
