import type {Expectations} from '../../adapter/expectations.ts';

export default {
    'Keyboard Navigation › can move to the beginning of the current line, then back to the end of the current line': {
        difference: 'Moving to the start of the line stops partway through the paragraph.',
        initialCheck: 'harness',
        evidence: 'Koenig\'s editor column is narrower than the playground\'s, so the long paragraph wraps and the start of the visual line is mid-paragraph. Koenig passes 0 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 3 of 3.'
    },
    'Keyboard Navigation › can navigate through the formatted text word by word': {
        difference: 'Fails when the test presses keys faster than Chrome reports each caret move to Lexical.',
        initialCheck: 'harness',
        evidence: 'Koenig passes 0 of 3 runs; Lexical\'s own 0.29.0 playground in Chrome 158 passes 0 of 3. At 0.38.2: Lexical\'s playground passes it, so it is no longer a Lexical failure. Koenig passes 2 of 2 runs when Playwright waits 25 ms between actions (PLAYWRIGHT_SLOWMO=25), so a key press arrives before Lexical has read the caret move before it, as for "Can delete block elements" at 0.25.0. A person\'s next key comes after Chrome reports the move. Koenig passes 0 of 3 runs; Lexical\'s own 0.38.2 playground in Chrome 158 passes 3 of 3.',
        flaky: true
    },
    'Keyboard Navigation › can navigate through the text with emoji word by word': {
        difference: 'Typing ":)" stays as text. The playground turns it into an emoji.',
        initialCheck: 'not-applicable',
        evidence: 'The playground\'s EmojisPlugin does the conversion; Koenig has no emoticon replacement. Koenig passes 0 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 3 of 3.'
    }
} satisfies Expectations;
