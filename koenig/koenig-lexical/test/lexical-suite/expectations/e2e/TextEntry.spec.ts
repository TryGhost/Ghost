import type {Expectations} from '../../adapter/expectations.ts';

export default {
    'TextEntry › Can insert a paragraph between two text nodes': {
        difference: 'Fails in Lexical 0.29.0 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 0 of 3 runs; Lexical\'s own 0.29.0 playground in Chrome 158 passes 0 of 3.',
        flaky: true
    },
    'TextEntry › Paragraphed text entry and selection': {
        difference: 'Typing ":)" stays as text. The playground turns it into an emoji.',
        initialCheck: 'not-applicable',
        evidence: 'The playground\'s EmojisPlugin does the conversion; Koenig has no emoticon replacement. Koenig passes 0 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 3 of 3.'
    },
    'TextEntry › First paragraph backspace handling': {
        difference: 'Fails in Lexical 0.29.0 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'The paragraph keeps an empty text node, in Koenig and in the playground alike. Koenig and the playground both passed it 3 of 3 at 0.22.0, so the change is Lexical\'s. Koenig passes 0 of 3 runs; Lexical\'s own 0.25.0 playground in Chrome 158 passes 1 of 3. Alone: Koenig passes 0 of 5. At 0.29.0: Koenig passes 0 of 3 runs; Lexical\'s own 0.29.0 playground in Chrome 158 passes 0 of 3.',
        flaky: true
    }
} satisfies Expectations;
