import type {Expectations} from '../../adapter/expectations.ts';

export default {
    'Regression test #1384 › Properly pastes in code blocks': {
        difference: 'The pasted code becomes Koenig\'s code card instead of Lexical\'s code block with highlighted tokens.',
        initialCheck: 'likely-intentional',
        evidence: 'Koenig passes 0 of 3 runs; Lexical\'s own 0.29.0 playground in Chrome 158 passes 0 of 3. At 0.38.2: Lexical\'s playground passes it, so it is no longer a Lexical failure. Koenig\'s CodeBlockNode is a card with a CodeMirror editor (kg-default-nodes). Koenig passes 0 of 3 runs; Lexical\'s own 0.38.2 playground in Chrome 158 passes 3 of 3.'
    }
} satisfies Expectations;
