import type {Expectations} from '../../adapter/expectations.ts';

export default {
    'Regression test #1083 › Backspace with ElementNode at the front of the selection': {
        difference: 'Fails in Lexical 0.13.1 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 1 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 0 of 3.',
        flaky: true
    }
} satisfies Expectations;
