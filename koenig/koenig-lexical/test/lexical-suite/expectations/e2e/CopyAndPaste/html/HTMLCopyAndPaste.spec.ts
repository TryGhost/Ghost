import type {Expectations} from '../../../../adapter/expectations.ts';

export default {
    'HTML CopyAndPaste › Copy + paste a code block with BR': {
        difference: 'Koenig makes its code card instead of Lexical\'s code block.',
        initialCheck: 'likely-intentional',
        verdict: 'intentional',
        evidence: 'Koenig has no CodeNode; code is a codeblock card (kg-default-nodes). Koenig passes 0 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 3 of 3.'
    },
    'HTML CopyAndPaste › Copy + paste a paragraph element between horizontal rules': {
        difference: 'Pasted horizontal rules become Koenig\'s divider cards, whose markup differs from the playground\'s <hr>.',
        initialCheck: 'likely-intentional',
        verdict: 'intentional',
        evidence: 'Koenig renders horizontal rules as its horizontalrule card (kg-default-nodes). Koenig passes 0 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 3 of 3.'
    },
    'HTML CopyAndPaste › Paste top level element in the middle of paragraph': {
        difference: 'The pasted <hr> becomes Koenig\'s divider card, whose DOM wraps the hr.',
        initialCheck: 'likely-intentional',
        evidence: 'Koenig passes 0 of 3 runs; Lexical\'s own 0.29.0 playground in Chrome 158 passes 0 of 3. At 0.38.2: Lexical\'s playground passes it, so it is no longer a Lexical failure. Koenig\'s HorizontalRuleNode is a card (kg-default-nodes). Koenig passes 0 of 3 runs; Lexical\'s own 0.38.2 playground in Chrome 158 passes 3 of 3.'
    }
} satisfies Expectations;
