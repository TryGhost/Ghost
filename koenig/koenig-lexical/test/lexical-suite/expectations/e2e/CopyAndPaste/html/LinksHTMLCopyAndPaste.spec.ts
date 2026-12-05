import type {Expectations} from '../../../../adapter/expectations.ts';

export default {
    'HTML Links CopyAndPaste › Copy + paste an anchor element': {
        difference: 'The link input is not open for the test to type the URL into.',
        initialCheck: 'harness',
        evidence: 'The playground\'s link button opens its link input and the test types the URL into it; the adapter\'s ".link" links the selection to "https://" straight away (toggleLink), so the input has closed by the time the test expects it focused. Koenig passes 0 of 3 runs; Lexical\'s own 0.22.0 playground in Chrome 158 passes 3 of 3.'
    },
    'HTML Links CopyAndPaste › Copy + paste in front of or after a link': {
        difference: 'Fails when the test presses keys faster than Chrome reports each caret move to Lexical.',
        initialCheck: 'harness',
        evidence: 'Koenig passes 0 of 3 runs; Lexical\'s own 0.29.0 playground in Chrome 158 passes 0 of 3. At 0.38.2: Lexical\'s playground passes it, so it is no longer a Lexical failure. Koenig passes 2 of 2 runs when Playwright waits 25 ms between actions (PLAYWRIGHT_SLOWMO=25), so a key press arrives before Lexical has read the caret move before it, as for "Can delete block elements" at 0.25.0. A person\'s next key comes after Chrome reports the move. Koenig passes 0 of 3 runs; Lexical\'s own 0.38.2 playground in Chrome 158 passes 3 of 3.',
        flaky: true
    },
    'HTML Links CopyAndPaste › Copy + paste link by selecting its (partial) content': {
        difference: 'Pasting the copied part of the link at the end of the paragraph leaves the paragraph unchanged.',
        initialCheck: 'likely-koenig-bug',
        evidence: 'Koenig passes 3 of 3 runs; Lexical\'s own 0.29.0 playground in Chrome 158 passes 0 of 3. Alone: Koenig passes 1 of 10. At 0.38.2: Lexical\'s playground passes it, so it is no longer a Lexical failure. Koenig copies the link\'s "in" correctly, but pasting it at the end of the paragraph changes nothing, at 0.29.0 and 0.38.2 alike, also when the paste waits 100 ms after the caret moves. Cause not found. It passes in full suite runs and fails alone. Koenig passes 3 of 3 runs; Lexical\'s own 0.38.2 playground in Chrome 158 passes 3 of 3. Alone: Koenig passes 0 of 10.',
        flaky: true
    },
    'HTML Links CopyAndPaste › Paste a link into text': {
        difference: 'Pasting a URL over a selected word leaves the word unlinked.',
        initialCheck: 'harness',
        evidence: 'Koenig passes 0 of 3 runs; Lexical\'s own 0.29.0 playground in Chrome 158 passes 0 of 3. At 0.38.2: Lexical\'s playground passes it, so it is no longer a Lexical failure. The test pastes the URL under the clipboard type "text", which Lexical\'s LinkPlugin reads; browsers give the same data as "text/plain", but the test\'s clipboard data doesn\'t. Koenig reads "text/plain" (KoenigBehaviourPlugin\'s paste handler), and paste-behaviour\'s "pasted on selected text converts to link" covers the same paste. Koenig passes 0 of 3 runs; Lexical\'s own 0.38.2 playground in Chrome 158 passes 3 of 3.',
        flaky: true
    },
    'HTML Links CopyAndPaste › Paste text into a link': {
        difference: 'Fails when the test presses keys faster than Chrome reports each caret move to Lexical.',
        initialCheck: 'harness',
        evidence: 'Koenig passes 0 of 3 runs; Lexical\'s own 0.29.0 playground in Chrome 158 passes 0 of 3. At 0.38.2: Lexical\'s playground passes it, so it is no longer a Lexical failure. Koenig passes 2 of 2 runs when Playwright waits 25 ms between actions (PLAYWRIGHT_SLOWMO=25), so a key press arrives before Lexical has read the caret move before it, as for "Can delete block elements" at 0.25.0. A person\'s next key comes after Chrome reports the move. Koenig passes 0 of 3 runs; Lexical\'s own 0.38.2 playground in Chrome 158 passes 3 of 3.',
        flaky: true
    },
    'HTML Links CopyAndPaste › Paste formatted text into a link': {
        difference: 'Fails when the test presses keys faster than Chrome reports each caret move to Lexical.',
        initialCheck: 'harness',
        evidence: 'Koenig passes 0 of 3 runs; Lexical\'s own 0.29.0 playground in Chrome 158 passes 0 of 3. At 0.38.2: Lexical\'s playground passes it, so it is no longer a Lexical failure. Koenig passes 2 of 2 runs when Playwright waits 25 ms between actions (PLAYWRIGHT_SLOWMO=25), so a key press arrives before Lexical has read the caret move before it, as for "Can delete block elements" at 0.25.0. A person\'s next key comes after Chrome reports the move. Koenig passes 0 of 3 runs; Lexical\'s own 0.38.2 playground in Chrome 158 passes 3 of 3.',
        flaky: true
    },
    'HTML Links CopyAndPaste › Paste a link into a link': {
        difference: 'Fails when the test presses keys faster than Chrome reports each caret move to Lexical.',
        initialCheck: 'harness',
        evidence: 'Koenig passes 0 of 3 runs; Lexical\'s own 0.29.0 playground in Chrome 158 passes 0 of 3. At 0.38.2: Lexical\'s playground passes it, so it is no longer a Lexical failure. Koenig passes 2 of 2 runs when Playwright waits 25 ms between actions (PLAYWRIGHT_SLOWMO=25), so a key press arrives before Lexical has read the caret move before it, as for "Can delete block elements" at 0.25.0. A person\'s next key comes after Chrome reports the move. Koenig passes 0 of 3 runs; Lexical\'s own 0.38.2 playground in Chrome 158 passes 3 of 3.',
        flaky: true
    },
    'HTML Links CopyAndPaste › Paste multiple blocks into a link': {
        difference: 'Fails when the test presses keys faster than Chrome reports each caret move to Lexical.',
        initialCheck: 'harness',
        evidence: 'Koenig passes 0 of 3 runs; Lexical\'s own 0.29.0 playground in Chrome 158 passes 0 of 3. At 0.38.2: Lexical\'s playground passes it, so it is no longer a Lexical failure. Koenig passes 2 of 2 runs when Playwright waits 25 ms between actions (PLAYWRIGHT_SLOWMO=25), so a key press arrives before Lexical has read the caret move before it, as for "Can delete block elements" at 0.25.0. A person\'s next key comes after Chrome reports the move. Koenig passes 0 of 3 runs; Lexical\'s own 0.38.2 playground in Chrome 158 passes 3 of 3.',
        flaky: true
    },
    'HTML Links CopyAndPaste › Copy + paste empty link #3193': {
        difference: 'Koenig drops the text-align: left that Lexical copies from the pasted HTML onto the paragraph and list items.',
        initialCheck: 'likely-intentional',
        evidence: 'Lexical 0.15 started copying a pasted block\'s text-align onto the blocks it creates, and Lexical 0.17.1\'s test expects it. kg-default-transforms\' registerDefaultTransforms strips alignment from paragraphs, headings, quotes and list items. Koenig passes 0 of 3 runs; Lexical\'s own 0.17.1 playground in Chrome 158 passes 3 of 3.'
    }
} satisfies Expectations;
