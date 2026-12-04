import type {Expectations} from '../../adapter/expectations.ts';

export default {
    'Extensions › document.execCommand("insertText") with all text backward selection': {
        difference: 'Fails in Lexical 0.17.1 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 2 of 3 runs; Lexical\'s own 0.17.1 playground in Chrome 158 passes 1 of 3.',
        flaky: true
    },
    'Extensions › document.execCommand("insertText") with all text forward selection': {
        difference: 'Fails in Lexical 0.17.1 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 2 of 3 runs; Lexical\'s own 0.17.1 playground in Chrome 158 passes 1 of 3.',
        flaky: true
    }
} satisfies Expectations;
