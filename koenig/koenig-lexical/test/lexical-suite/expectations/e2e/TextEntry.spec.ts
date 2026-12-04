import type {Expectations} from '../../adapter/expectations.ts';

export default {
    'TextEntry › Can type \'Hello\' as a header and insert a paragraph before': {
        difference: 'Fails in Lexical 0.17.1 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 2 of 3 runs; Lexical\'s own 0.17.1 playground in Chrome 158 passes 2 of 3.',
        flaky: true
    },
    'TextEntry › Can insert a paragraph between two text nodes': {
        difference: 'Fails in Lexical 0.17.1 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 0 of 3 runs; Lexical\'s own 0.17.1 playground in Chrome 158 passes 0 of 3.',
        flaky: true
    },
    'TextEntry › Paragraphed text entry and selection': {
        difference: 'Typing ":)" stays as text. The playground turns it into an emoji.',
        initialCheck: 'not-applicable',
        evidence: 'The playground\'s EmojisPlugin does the conversion; Koenig has no emoticon replacement. Koenig passes 0 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 3 of 3.'
    },
    'TextEntry › Can select and delete a word': {
        difference: 'Fails in Lexical 0.17.1 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 1 of 3 runs; Lexical\'s own 0.17.1 playground in Chrome 158 passes 2 of 3.',
        flaky: true
    },
    'TextEntry › Mix of paragraphs and break points': {
        difference: 'Fails in Lexical 0.17.1 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 1 of 3 runs; Lexical\'s own 0.17.1 playground in Chrome 158 passes 0 of 3.',
        flaky: true
    },
    'TextEntry › Empty paragraph and new line node selection': {
        difference: 'Fails in Lexical 0.17.1 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Passes 20 of 20 runs in Lexical\'s own 0.13.1 playground and 9 of 20 in Koenig, but the cause is Lexical\'s: in the failing runs Lexical ignores the ArrowRight, so it still thinks the caret is at the start of the document. Koenig\'s ArrowLeft handler (KoenigBehaviourPlugin) then calls cursorDidExitAtTop and focus moves to the post title. In the playground the same stale selection does no visible harm. At 0.17.1: Koenig passes 0 of 3 runs; Lexical\'s own 0.17.1 playground in Chrome 158 passes 3 of 3. Run alone, Koenig passes 3 of 4 runs, failing at the same step, and the playground 10 of 10.',
        flaky: true
    }
} satisfies Expectations;
