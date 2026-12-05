import type {Expectations} from '../../adapter/expectations.ts';

export default {
    'Regression test #399 › Supports Ctrl-O as an open line command': {
        difference: 'Fails in Lexical 0.29.0 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 0 of 3 runs; Lexical\'s own 0.29.0 playground in Chrome 158 passes 1 of 3.',
        flaky: true
    }
} satisfies Expectations;
