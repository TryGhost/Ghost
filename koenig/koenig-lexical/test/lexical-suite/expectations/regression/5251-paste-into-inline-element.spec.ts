import type {Expectations} from '../../adapter/expectations.ts';

export default {
    'Regression test #5251 › Correctly pastes rich content inside an inline element': {
        difference: 'Fails in Lexical 0.22.0 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 0 of 3 runs; Lexical\'s own 0.22.0 playground in Chrome 158 passes 0 of 3.',
        flaky: true
    }
} satisfies Expectations;
