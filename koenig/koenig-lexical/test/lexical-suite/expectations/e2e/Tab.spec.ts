import type {Expectations} from '../../adapter/expectations.ts';

export default {
    'Tab › can tab + IME': {
        difference: 'Tab doesn\'t indent the paragraph.',
        initialCheck: 'likely-intentional',
        verdict: 'intentional',
        evidence: 'Koenig handles Tab itself (KoenigBehaviourPlugin, KEY_TAB_COMMAND); Lexical indents through the playground\'s TabIndentationPlugin. Koenig passes 0 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 3 of 3.'
    },
    'Tab › can tab inside code block #4399': {
        difference: 'Koenig makes its code card instead of Lexical\'s code block.',
        initialCheck: 'likely-intentional',
        verdict: 'intentional',
        evidence: 'Koenig has no CodeNode; code is a codeblock card (kg-default-nodes). Koenig passes 0 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 3 of 3.'
    }
} satisfies Expectations;
