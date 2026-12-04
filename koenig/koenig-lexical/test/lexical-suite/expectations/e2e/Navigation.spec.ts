import type {Expectations} from '../../adapter/expectations.ts';

export default {
    'Keyboard Navigation › can move to the beginning of the current line, then back to the end of the current line': {
        difference: 'Moving to the start of the line stops partway through the paragraph.',
        initialCheck: 'harness',
        evidence: 'Koenig\'s editor column is narrower than the playground\'s, so the long paragraph wraps and the start of the visual line is mid-paragraph. Koenig passes 0 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 3 of 3.'
    },
    'Keyboard Navigation › can navigate through the formatted text word by word': {
        difference: 'Fails in Lexical 0.22.0 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 0 of 3 runs; Lexical\'s own 0.22.0 playground in Chrome 158 passes 0 of 3.',
        flaky: true
    },
    'Keyboard Navigation › can navigate through the text with emoji word by word': {
        difference: 'Typing ":)" stays as text. The playground turns it into an emoji.',
        initialCheck: 'not-applicable',
        evidence: 'The playground\'s EmojisPlugin does the conversion; Koenig has no emoticon replacement. Koenig passes 0 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 3 of 3.'
    }
} satisfies Expectations;
