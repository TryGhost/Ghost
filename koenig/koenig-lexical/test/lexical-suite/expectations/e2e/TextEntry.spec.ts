import type {Expectations} from '../../adapter/expectations.ts';

export default {
    'TextEntry › Paragraphed text entry and selection': {
        difference: 'Typing ":)" stays as text. The playground turns it into an emoji.',
        initialCheck: 'not-applicable',
        evidence: 'The playground\'s EmojisPlugin does the conversion; Koenig has no emoticon replacement. Koenig passes 0 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 3 of 3.'
    }
} satisfies Expectations;
