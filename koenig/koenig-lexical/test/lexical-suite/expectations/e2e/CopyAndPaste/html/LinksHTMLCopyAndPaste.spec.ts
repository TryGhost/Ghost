import type {Expectations} from '../../../../adapter/expectations.ts';

export default {
    'HTML Links CopyAndPaste › Copy + paste an anchor element': {
        difference: 'The link input is not open for the test to type the URL into.',
        initialCheck: 'harness',
        evidence: 'The playground\'s link button opens its link input and the test types the URL into it; the adapter\'s ".link" links the selection to "https://" straight away (toggleLink), so the input has closed by the time the test expects it focused. Koenig passes 0 of 3 runs; Lexical\'s own 0.22.0 playground in Chrome 158 passes 3 of 3.'
    }
} satisfies Expectations;
