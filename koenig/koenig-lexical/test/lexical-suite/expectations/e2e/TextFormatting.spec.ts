import type {Expectations} from '../../adapter/expectations.ts';

export default {
    'TextFormatting › Can select text and boldify it with the shortcut': {
        difference: 'Fails in Lexical 0.13.1 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 1 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 1 of 3.',
        flaky: true
    },
    'TextFormatting › Can select text and italicify it with the shortcut': {
        difference: 'Fails in Lexical 0.13.1 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 0 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 1 of 3.',
        flaky: true
    },
    'TextFormatting › Can select text and underline+strikethrough': {
        difference: 'Uses the playground action ".strikethrough", which the adapter can\'t reproduce: playground UI.',
        initialCheck: 'harness'
    },
    'TextFormatting › Can select text and increase the font-size': {
        difference: 'Uses the playground action ".font-increment", which the adapter can\'t reproduce: playground UI.',
        initialCheck: 'not-applicable'
    },
    'TextFormatting › Can select text with different size and increase the font-size relatively': {
        difference: 'Uses the playground action ".font-increment", which the adapter can\'t reproduce: playground UI.',
        initialCheck: 'not-applicable'
    },
    'TextFormatting › Can select text and decrease the font-size': {
        difference: 'Uses the playground action ".font-decrement", which the adapter can\'t reproduce: playground UI.',
        initialCheck: 'not-applicable'
    },
    'TextFormatting › Can select text with different size and decrease the font-size relatively': {
        difference: 'Uses the playground action ".font-decrement", which the adapter can\'t reproduce: playground UI.',
        initialCheck: 'not-applicable'
    },
    'TextFormatting › Can select text and change the font-size and font-family': {
        difference: 'Uses the playground action ".font-increment", which the adapter can\'t reproduce: playground UI.',
        initialCheck: 'not-applicable'
    },
    'TextFormatting › Can select text and update font size by entering the value': {
        difference: 'Uses the playground action ".font-size-input", which the adapter can\'t reproduce: playground UI.',
        initialCheck: 'not-applicable'
    },
    'TextFormatting › Can select text with different size and update font size by entering the value': {
        difference: 'Uses the playground action ".font-decrement", which the adapter can\'t reproduce: playground UI.',
        initialCheck: 'not-applicable'
    },
    'TextFormatting › Can select multiple text parts and format them with shortcuts': {
        difference: 'Fails in Lexical 0.13.1 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 1 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 0 of 3.',
        flaky: true
    },
    'TextFormatting › Regression #2439: can format backwards when at first text node boundary': {
        difference: 'Fails in Lexical 0.13.1 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 0 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 0 of 3.',
        flaky: true
    },
    'TextFormatting › The active state of the button in the toolbar should to be displayed correctly': {
        difference: 'Fails in Lexical 0.13.1 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 0 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 1 of 3.',
        flaky: true
    },
    'TextFormatting › Regression #2523: can toggle format when selecting a TextNode edge followed by a non TextNode; ': {
        difference: 'Uses the playground action "insertSampleImage", which the adapter can\'t reproduce: Koenig has no equivalent.',
        initialCheck: 'not-applicable'
    },
    'TextFormatting › Multiline selection format ignores new lines': {
        difference: 'The test checks the playground\'s own toolbar, which Koenig doesn\'t have.',
        initialCheck: 'harness',
        evidence: 'Koenig passes 0 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 3 of 3.'
    }
} satisfies Expectations;
