import type {Expectations} from '../../adapter/expectations.ts';

export default {
    'Regression test #3136 › Correctly pastes rich content when the selection is followed by an inline element': {
        difference: 'Fails in Lexical 0.22.0 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 0 of 3 runs; Lexical\'s own 0.22.0 playground in Chrome 158 passes 0 of 3.',
        flaky: true
    },
    'Regression test #3136 › Correctly pastes rich content when the selection is preceded by an inline element': {
        difference: 'Fails in Lexical 0.22.0 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 0 of 3 runs; Lexical\'s own 0.22.0 playground in Chrome 158 passes 0 of 3.',
        flaky: true
    }
} satisfies Expectations;
