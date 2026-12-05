import type {Expectations} from '../../adapter/expectations.ts';

export default {
    'Markdown › Should test markdown with the (``` ) trigger. Should include undo and redo.': {
        difference: 'Koenig makes its code card instead of Lexical\'s code block.',
        initialCheck: 'likely-intentional',
        verdict: 'intentional',
        evidence: 'Koenig has no CodeNode; code is a codeblock card (kg-default-nodes). Koenig passes 0 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 3 of 3.'
    },
    'Markdown › Should test importing markdown (- ) trigger.': {
        difference: 'Uses the playground action "i.markdown", which the adapter can\'t reproduce: playground UI.',
        initialCheck: 'not-applicable'
    },
    'Markdown › Should test markdown with the (*** ) trigger. Should include undo and redo.': {
        difference: 'The shortcut makes Koenig\'s divider card, whose markup differs from the playground\'s <hr>.',
        initialCheck: 'likely-intentional',
        verdict: 'intentional',
        evidence: 'Koenig renders horizontal rules as its horizontalrule card (kg-default-nodes). Koenig passes 0 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 3 of 3.'
    },
    'Markdown › Should test markdown with the (--- ) trigger. Should include undo and redo.': {
        difference: 'The shortcut makes Koenig\'s divider card, whose markup differs from the playground\'s <hr>.',
        initialCheck: 'likely-intentional',
        verdict: 'intentional',
        evidence: 'Koenig renders horizontal rules as its horizontalrule card (kg-default-nodes). Koenig passes 0 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 3 of 3.'
    },
    'Markdown › Should test importing markdown (_**test**_ ) trigger.': {
        difference: 'Uses the playground action "i.markdown", which the adapter can\'t reproduce: playground UI.',
        initialCheck: 'not-applicable'
    },
    'Markdown › can convert "--- " shortcut': {
        difference: 'The shortcut makes Koenig\'s divider card, whose markup differs from the playground\'s <hr>.',
        initialCheck: 'likely-intentional',
        evidence: 'Koenig renders horizontal rules as its horizontalrule card (kg-default-nodes), as for the "*** " shortcut. Lexical\'s own 0.17.1 playground now passes this test, so it is no longer a Lexical failure. Koenig passes 0 of 3 runs; Lexical\'s own 0.17.1 playground in Chrome 158 passes 3 of 3.'
    },
    'Markdown › can convert "*** " shortcut': {
        difference: 'The shortcut makes Koenig\'s divider card, whose markup differs from the playground\'s <hr>.',
        initialCheck: 'likely-intentional',
        verdict: 'intentional',
        evidence: 'Koenig renders horizontal rules as its horizontalrule card (kg-default-nodes). Koenig passes 0 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 3 of 3.'
    },
    'Markdown › can convert "hello *world*!" shortcut': {
        difference: 'Uses the playground action ".action-button .markdown", which the adapter can\'t reproduce: playground UI.',
        initialCheck: 'not-applicable'
    },
    'Markdown › can convert "hello **world**!" shortcut': {
        difference: 'Uses the playground action ".action-button .markdown", which the adapter can\'t reproduce: playground UI.',
        initialCheck: 'not-applicable'
    },
    'Markdown › can convert "hello ***world***!" shortcut': {
        difference: 'Uses the playground action ".action-button .markdown", which the adapter can\'t reproduce: playground UI.',
        initialCheck: 'not-applicable'
    },
    'Markdown › can convert "hello ___world___!" shortcut': {
        difference: 'Uses the playground action ".action-button .markdown", which the adapter can\'t reproduce: playground UI.',
        initialCheck: 'not-applicable'
    },
    'Markdown › can convert "hello [world](https://www.test.com)!" shortcut': {
        difference: 'Uses the playground action ".action-button .markdown", which the adapter can\'t reproduce: playground UI.',
        initialCheck: 'not-applicable'
    },
    'Markdown › can convert "~~_**hello world**_~~!" shortcut': {
        difference: 'Uses the playground action ".action-button .markdown", which the adapter can\'t reproduce: playground UI.',
        initialCheck: 'not-applicable'
    },
    'Markdown › can convert "~~_hello world_~~!" shortcut': {
        difference: 'Uses the playground action ".action-button .markdown", which the adapter can\'t reproduce: playground UI.',
        initialCheck: 'not-applicable'
    },
    'Markdown › can convert "~~**hello world**~~!" shortcut': {
        difference: 'Uses the playground action ".action-button .markdown", which the adapter can\'t reproduce: playground UI.',
        initialCheck: 'not-applicable'
    },
    'Markdown › can convert "_**hello world**_!" shortcut': {
        difference: 'Uses the playground action ".action-button .markdown", which the adapter can\'t reproduce: playground UI.',
        initialCheck: 'not-applicable'
    },
    'Markdown › can convert markdown text into rich text': {
        difference: 'Uses the playground action ".action-button .markdown", which the adapter can\'t reproduce: playground UI.',
        initialCheck: 'not-applicable'
    },
    'Markdown › can type text with markdown': {
        difference: 'Typing "---" makes Koenig\'s divider card, whose markup differs from the playground\'s <hr>. The rest of the document after it isn\'t compared, because the assertion stops at the first difference.',
        initialCheck: 'likely-intentional',
        verdict: 'intentional',
        evidence: 'Koenig renders horizontal rules as its horizontalrule card (kg-default-nodes). Koenig passes 0 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 3 of 3.'
    },
    'Markdown › can export text format next to a newline': {
        difference: 'Uses the playground action ".action-button .markdown", which the adapter can\'t reproduce: playground UI.',
        initialCheck: 'not-applicable'
    },
    'Markdown › can import single decorator node (#2604)': {
        difference: 'Uses the playground action ".action-button .markdown", which the adapter can\'t reproduce: playground UI.',
        initialCheck: 'not-applicable'
    },
    'Markdown › can import several text match transformers in a same line (#5385)': {
        difference: 'Uses the playground action ".action-button .markdown", which the adapter can\'t reproduce: playground UI.',
        initialCheck: 'not-applicable'
    },
    'Markdown › can convert "10:20:30:smile:" shortcut': {
        difference: 'Uses the playground action ".action-button .markdown", which the adapter can\'t reproduce: playground UI.',
        initialCheck: 'not-applicable'
    },
    'Markdown › keep list marker on its own items': {
        difference: 'Uses the playground action ".action-button .markdown", which the adapter can\'t reproduce: playground UI.',
        initialCheck: 'not-applicable'
    },
    'Markdown › keep list marker on its own items with copy/paste': {
        difference: 'Uses the playground action ".action-button .markdown", which the adapter can\'t reproduce: playground UI.',
        initialCheck: 'not-applicable'
    }
} satisfies Expectations;
