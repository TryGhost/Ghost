import type {Expectations} from '../../adapter/expectations.ts';

export default {
    'Regression test #5251 › Element node in the middle of a bullet list and selecting doesn\'t crash': {
        difference: 'The test puts a divider inside a list, which Koenig\'s "---" shortcut can\'t do.',
        initialCheck: 'harness',
        evidence: 'The adapter maps the insert menu\'s divider to typing "---", which Koenig only turns into a divider in a paragraph. Koenig passes 0 of 3 runs; Lexical\'s own 0.17.1 playground in Chrome 158 passes 3 of 3.'
    }
} satisfies Expectations;
