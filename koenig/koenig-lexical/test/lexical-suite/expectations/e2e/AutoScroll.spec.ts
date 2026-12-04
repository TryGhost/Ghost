import type {Expectations} from '../../adapter/expectations.ts';

export default {
    'Auto scroll while typing › Can auto scroll if content editable element is scrollable': {
        difference: 'The test makes a playground element scrollable, and Koenig\'s demo doesn\'t have that element.',
        initialCheck: 'harness',
        evidence: 'Koenig passes 0 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 3 of 3.'
    },
    'Auto scroll while typing › Can auto scroll if parent element is scrollable': {
        difference: 'The test makes a playground element scrollable, and Koenig\'s demo doesn\'t have that element.',
        initialCheck: 'harness',
        evidence: 'Koenig passes 0 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 3 of 3.'
    }
} satisfies Expectations;
