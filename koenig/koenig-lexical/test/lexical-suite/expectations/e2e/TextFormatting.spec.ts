import type {Expectations} from '../../adapter/expectations.ts';

export default {
    'TextFormatting › Can select text and boldify it with the shortcut': {
        difference: 'Fails when the test presses keys faster than Chrome reports each caret move to Lexical.',
        initialCheck: 'harness',
        evidence: 'Koenig passes 2 of 3 runs; Lexical\'s own 0.17.1 playground in Chrome 158 passes 3 of 3. Run alone 10 times, the playground passes 8 and Koenig passes 3 of 4. At 0.22.0: Koenig passes 1 of 3 runs; Lexical\'s own 0.22.0 playground in Chrome 158 passes 2 of 3. At 0.25.0: Koenig passes 3 of 3 runs; Lexical\'s own 0.25.0 playground in Chrome 158 passes 3 of 3. Alone: Koenig passes 5 of 10. At 0.29.0: Koenig passes 3 of 3 runs; Lexical\'s own 0.29.0 playground in Chrome 158 passes 2 of 3. Alone: Koenig passes 7 of 10. At 0.38.2: Lexical\'s playground passes it, so it is no longer a Lexical failure. Koenig passes 2 of 2 runs when Playwright waits 25 ms between actions (PLAYWRIGHT_SLOWMO=25), so a key press arrives before Lexical has read the caret move before it, as for "Can delete block elements" at 0.25.0. A person\'s next key comes after Chrome reports the move. Koenig passes 1 of 3 runs; Lexical\'s own 0.38.2 playground in Chrome 158 passes 3 of 3.',
        flaky: true
    },
    'TextFormatting › Can select text and italicify it with the shortcut': {
        difference: 'Fails when the test presses keys faster than Chrome reports each caret move to Lexical.',
        initialCheck: 'harness',
        evidence: 'Koenig passes 3 of 3 runs and 10 of 10 run with the other listed tests that passed, but failed 1 of 3 full suite runs, leaving the text unformatted; Lexical\'s own 0.22.0 playground in Chrome 158 passes 1 of 3. At 0.25.0: Koenig passes 3 of 3 runs; Lexical\'s own 0.25.0 playground in Chrome 158 passes 0 of 3. Alone: Koenig passes 7 of 10. At 0.29.0: Koenig passes 2 of 3 runs; Lexical\'s own 0.29.0 playground in Chrome 158 passes 1 of 3. At 0.38.2: Lexical\'s playground passes it, so it is no longer a Lexical failure. Koenig passes 2 of 2 runs when Playwright waits 25 ms between actions (PLAYWRIGHT_SLOWMO=25), so a key press arrives before Lexical has read the caret move before it, as for "Can delete block elements" at 0.25.0. A person\'s next key comes after Chrome reports the move. Koenig passes 1 of 3 runs; Lexical\'s own 0.38.2 playground in Chrome 158 passes 3 of 3.',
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
        difference: 'Fails when the test presses keys faster than Chrome reports each caret move to Lexical.',
        initialCheck: 'harness',
        evidence: 'Koenig passes 0 of 3 runs; Lexical\'s own 0.29.0 playground in Chrome 158 passes 0 of 3. At 0.38.2: Lexical\'s playground passes it, so it is no longer a Lexical failure. Koenig passes 2 of 2 runs when Playwright waits 25 ms between actions (PLAYWRIGHT_SLOWMO=25), so a key press arrives before Lexical has read the caret move before it, as for "Can delete block elements" at 0.25.0. A person\'s next key comes after Chrome reports the move. Koenig passes 1 of 3 runs; Lexical\'s own 0.38.2 playground in Chrome 158 passes 3 of 3.',
        flaky: true
    },
    'TextFormatting › Regression #2439: can format backwards when at first text node boundary': {
        difference: 'Fails when the test presses keys faster than Chrome reports each caret move to Lexical.',
        initialCheck: 'harness',
        evidence: 'Koenig passes 0 of 3 runs; Lexical\'s own 0.29.0 playground in Chrome 158 passes 0 of 3. At 0.38.2: Lexical\'s playground passes it, so it is no longer a Lexical failure. Koenig passes 2 of 2 runs when Playwright waits 25 ms between actions (PLAYWRIGHT_SLOWMO=25), so a key press arrives before Lexical has read the caret move before it, as for "Can delete block elements" at 0.25.0. A person\'s next key comes after Chrome reports the move. Koenig passes 0 of 3 runs; Lexical\'s own 0.38.2 playground in Chrome 158 passes 3 of 3.',
        flaky: true
    },
    'TextFormatting › The active state of the button in the toolbar should to be displayed correctly': {
        difference: 'The test reads the playground toolbar\'s own class names, which Koenig\'s toolbar doesn\'t use.',
        initialCheck: 'harness',
        evidence: 'The test checks for .floating-text-format-popup .popup-item.active and .toolbar .toolbar-item.active inside page.evaluate, which the adapter can\'t map. Lexical\'s own 0.17.1 playground now passes it. Koenig passes 0 of 3 runs; Lexical\'s own 0.17.1 playground in Chrome 158 passes 3 of 3.'
    },
    'TextFormatting › Regression #2523: can toggle format when selecting a TextNode edge followed by a non TextNode; ': {
        difference: 'Uses the playground action "insertSampleImage", which the adapter can\'t reproduce: Koenig has no equivalent.',
        initialCheck: 'not-applicable'
    },
    'TextFormatting › Multiline selection format ignores new lines': {
        difference: 'The test checks the playground\'s own toolbar, which Koenig doesn\'t have.',
        initialCheck: 'harness',
        evidence: 'Koenig passes 0 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 3 of 3.'
    },
    'TextFormatting › Can select text and change it to lowercase': {
        difference: 'The case-format shortcut leaves the text unchanged.',
        initialCheck: 'not-applicable',
        evidence: 'Lexical 0.22 added lowercase, uppercase and capitalize text formats, applied here with the playground\'s shortcuts. Koenig doesn\'t offer these formats. Koenig passes 0 of 3 runs; Lexical\'s own 0.22.0 playground in Chrome 158 passes 1 of 3.'
    },
    'TextFormatting › Can select text and change it to uppercase': {
        difference: 'The case-format shortcut leaves the text unchanged.',
        initialCheck: 'not-applicable',
        evidence: 'Lexical 0.22 added lowercase, uppercase and capitalize text formats, applied here with the playground\'s shortcuts. Koenig doesn\'t offer these formats. Koenig passes 0 of 3 runs; Lexical\'s own 0.22.0 playground in Chrome 158 passes 2 of 3.'
    },
    'TextFormatting › Can select text and change it to capitalize': {
        difference: 'The case-format shortcut leaves the text unchanged.',
        initialCheck: 'not-applicable',
        evidence: 'Lexical 0.22 added lowercase, uppercase and capitalize text formats, applied here with the playground\'s shortcuts. Koenig doesn\'t offer these formats. Koenig passes 0 of 3 runs; Lexical\'s own 0.22.0 playground in Chrome 158 passes 3 of 3.'
    },
    'TextFormatting › Pressing Space resets lowercase format': {
        difference: 'The case-format shortcut leaves the text unchanged.',
        initialCheck: 'not-applicable',
        evidence: 'Lexical 0.22 added lowercase, uppercase and capitalize text formats, applied here with the playground\'s shortcuts. Koenig doesn\'t offer these formats. Koenig passes 0 of 3 runs; Lexical\'s own 0.22.0 playground in Chrome 158 passes 3 of 3.'
    },
    'TextFormatting › Pressing Tab resets lowercase format': {
        difference: 'The case-format shortcut leaves the text unchanged.',
        initialCheck: 'not-applicable',
        evidence: 'Lexical 0.22 added lowercase, uppercase and capitalize text formats, applied here with the playground\'s shortcuts. Koenig doesn\'t offer these formats. Koenig passes 0 of 3 runs; Lexical\'s own 0.22.0 playground in Chrome 158 passes 3 of 3.'
    },
    'TextFormatting › Pressing Space resets uppercase format': {
        difference: 'The case-format shortcut leaves the text unchanged.',
        initialCheck: 'not-applicable',
        evidence: 'Lexical 0.22 added lowercase, uppercase and capitalize text formats, applied here with the playground\'s shortcuts. Koenig doesn\'t offer these formats. Koenig passes 0 of 3 runs; Lexical\'s own 0.22.0 playground in Chrome 158 passes 3 of 3.'
    },
    'TextFormatting › Pressing Tab resets uppercase format': {
        difference: 'The case-format shortcut leaves the text unchanged.',
        initialCheck: 'not-applicable',
        evidence: 'Lexical 0.22 added lowercase, uppercase and capitalize text formats, applied here with the playground\'s shortcuts. Koenig doesn\'t offer these formats. Koenig passes 0 of 3 runs; Lexical\'s own 0.22.0 playground in Chrome 158 passes 3 of 3.'
    },
    'TextFormatting › Pressing Space resets capitalize format': {
        difference: 'The case-format shortcut leaves the text unchanged.',
        initialCheck: 'not-applicable',
        evidence: 'Lexical 0.22 added lowercase, uppercase and capitalize text formats, applied here with the playground\'s shortcuts. Koenig doesn\'t offer these formats. Koenig passes 0 of 3 runs; Lexical\'s own 0.22.0 playground in Chrome 158 passes 3 of 3.'
    },
    'TextFormatting › Pressing Tab resets capitalize format': {
        difference: 'The case-format shortcut leaves the text unchanged.',
        initialCheck: 'not-applicable',
        evidence: 'Lexical 0.22 added lowercase, uppercase and capitalize text formats, applied here with the playground\'s shortcuts. Koenig doesn\'t offer these formats. Koenig passes 0 of 3 runs; Lexical\'s own 0.22.0 playground in Chrome 158 passes 3 of 3.'
    }
} satisfies Expectations;
