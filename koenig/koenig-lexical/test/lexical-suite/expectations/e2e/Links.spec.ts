import type {Expectations} from '../../adapter/expectations.ts';

export default {
    'Links › Can convert a text node into a link': {
        difference: 'After the link\'s URL is changed, Koenig puts the caret at the end of the link instead of keeping the link\'s text selected.',
        initialCheck: 'likely-intentional',
        evidence: 'Koenig\'s LinkActionToolbar collapses the selection after updating a link, with the comment "remove selection to avoid format menu popup". Koenig passes 0 of 5 runs.'
    },
    'Links › Can create a link in a list and insert a paragraph at the start': {
        difference: 'Fails in Lexical 0.29.0 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Enter replaces the selected link text, so Lexical has not read the caret move just before it. Koenig fails 5 of 5 runs that follow another passing test in the same worker, and passes when the test runs first in a worker. Lexical\'s own 0.13.1 playground in Chrome 158 passes 2 of 3. At 0.17.1: Koenig passes 0 of 3 runs; Lexical\'s own 0.17.1 playground in Chrome 158 passes 1 of 3. At 0.22.0: Koenig passes 1 of 3 runs; Lexical\'s own 0.22.0 playground in Chrome 158 passes 2 of 3. At 0.25.0: Koenig passes 1 of 3 runs; Lexical\'s own 0.25.0 playground in Chrome 158 passes 1 of 3. At 0.29.0: Koenig passes 0 of 3 runs; Lexical\'s own 0.29.0 playground in Chrome 158 passes 1 of 3.',
        flaky: true
    },
    'Links › Can create a link with some text after, insert paragraph, then backspace, it should merge correctly': {
        difference: 'Fails in Lexical 0.29.0 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 0 of 3 runs; Lexical\'s own 0.29.0 playground in Chrome 158 passes 0 of 3.',
        flaky: true
    },
    'Links › Can create a link then replace it with plain text': {
        difference: 'Fails in Lexical 0.29.0 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 3 of 3 runs; Lexical\'s own 0.29.0 playground in Chrome 158 passes 2 of 3. Alone: Koenig passes 7 of 10.',
        flaky: true
    },
    'Links › Can create a link then replace it with plain text #2': {
        difference: 'Fails in Lexical 0.29.0 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 1 of 3 runs; Lexical\'s own 0.29.0 playground in Chrome 158 passes 3 of 3. Alone: Koenig passes 9 of 10.',
        flaky: true
    },
    'Links › Can create a link then partly replace it with plain text': {
        difference: 'Fails in Lexical 0.29.0 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 1 of 3 runs; Lexical\'s own 0.29.0 playground in Chrome 158 passes 2 of 3.',
        flaky: true
    },
    'Links › It can insert text inside a link after a formatted text node': {
        difference: 'Fails in Lexical 0.29.0 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 0 of 3 runs; Lexical\'s own 0.29.0 playground in Chrome 158 passes 1 of 3.',
        flaky: true
    },
    'Links › It can insert text inside a link before a formatted text node': {
        difference: 'Fails in Lexical 0.29.0 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 0 of 3 runs; Lexical\'s own 0.29.0 playground in Chrome 158 passes 0 of 3.',
        flaky: true
    },
    'Links › Can delete text up to a link and then add text after': {
        difference: 'Fails in Lexical 0.29.0 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 0 of 3 runs; Lexical\'s own 0.29.0 playground in Chrome 158 passes 0 of 3.',
        flaky: true
    },
    'Links › Can convert part of a text node into a link with forwards selection': {
        difference: 'After linking, the selection points into the link\'s text instead of at the link element.',
        initialCheck: 'harness',
        evidence: 'Koenig\'s link input leaves the caret at the end of the link, so the adapter restores the selection as text offsets, which land in text nodes. Koenig passes 0 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 3 of 3.'
    },
    'Links › Can convert part of a text node into a link with backwards selection': {
        difference: 'Changing the link\'s URL leaves the link unchanged.',
        initialCheck: 'harness',
        evidence: 'Koenig\'s link input leaves the caret at the end of the link, so after linking the adapter re-creates the backward selection from text offsets. Lexical reads the selection\'s start, at the end of the text before the link, as a point on the link element, where the playground\'s own selection stays in that text. Setting the URL with that selection leaves the link unchanged. A backward selection made with Shift+Left in Koenig changes the URL correctly.'
    },
    'Links › Can handle pressing Enter inside a Link': {
        difference: 'Fails in Lexical 0.29.0 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 0 of 3 runs; Lexical\'s own 0.29.0 playground in Chrome 158 passes 0 of 3.',
        flaky: true
    },
    'Links › Can handle pressing Enter inside a Link containing multiple TextNodes': {
        difference: 'Fails in Lexical 0.29.0 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 0 of 3 runs; Lexical\'s own 0.29.0 playground in Chrome 158 passes 0 of 3.',
        flaky: true
    },
    'Links › Can handle pressing Enter at the beginning of a Link': {
        difference: 'Fails in Lexical 0.29.0 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 0 of 3 runs; Lexical\'s own 0.29.0 playground in Chrome 158 passes 0 of 3.',
        flaky: true
    },
    'Links › Inserting text either side of links › Inserting text before links › Start-of-paragraph links › Can insert text before a start-of-paragraph link, via pasting plain text': {
        difference: 'Fails in Lexical 0.29.0 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 0 of 3 runs; Lexical\'s own 0.29.0 playground in Chrome 158 passes 0 of 3.',
        flaky: true
    },
    'Links › Inserting text either side of links › Inserting text before links › Mid-paragraph links › Can insert text before a mid-paragraph link, via typing': {
        difference: 'Fails in Lexical 0.29.0 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 2 of 3 runs; Lexical\'s own 0.29.0 playground in Chrome 158 passes 0 of 3.',
        flaky: true
    },
    'Links › Inserting text either side of links › Inserting text before links › Mid-paragraph links › Can insert text before a mid-paragraph link, via pasting plain text': {
        difference: 'Fails in Lexical 0.29.0 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 0 of 3 runs; Lexical\'s own 0.29.0 playground in Chrome 158 passes 0 of 3.',
        flaky: true
    },
    'Links › Inserting text either side of links › Inserting text before links › Mid-paragraph links › Can insert text before a mid-paragraph link, via pasting HTML': {
        difference: 'Fails in Lexical 0.29.0 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 0 of 3 runs; Lexical\'s own 0.29.0 playground in Chrome 158 passes 0 of 3.',
        flaky: true
    },
    'Links › Inserting text either side of links › Inserting text before links › Mid-paragraph links › Can insert text before a mid-paragraph link, via pasting Lexical text': {
        difference: 'Fails in Lexical 0.29.0 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 0 of 3 runs; Lexical\'s own 0.29.0 playground in Chrome 158 passes 1 of 3.',
        flaky: true
    },
    'Links › Inserting text either side of links › Inserting text before links › End-of-paragraph links › Can insert text before an end-of-paragraph link, via pasting plain text': {
        difference: 'Fails in Lexical 0.29.0 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 0 of 3 runs; Lexical\'s own 0.29.0 playground in Chrome 158 passes 0 of 3.',
        flaky: true
    },
    'Links › Inserting text either side of links › Inserting text after links › Start-of-paragraph links › Can insert text after a start-of-paragraph link, via pasting plain text': {
        difference: 'Fails in Lexical 0.29.0 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 0 of 3 runs; Lexical\'s own 0.29.0 playground in Chrome 158 passes 0 of 3.',
        flaky: true
    },
    'Links › Inserting text either side of links › Inserting text after links › Mid-paragraph links › Can insert text after a mid-paragraph link, via typing': {
        difference: 'Fails in Lexical 0.29.0 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 1 of 3 runs; Lexical\'s own 0.29.0 playground in Chrome 158 passes 2 of 3.',
        flaky: true
    },
    'Links › Inserting text either side of links › Inserting text after links › Mid-paragraph links › Can insert text after a mid-paragraph link, via pasting plain text': {
        difference: 'Fails in Lexical 0.29.0 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 0 of 3 runs; Lexical\'s own 0.29.0 playground in Chrome 158 passes 0 of 3.',
        flaky: true
    },
    'Links › Inserting text either side of links › Inserting text after links › End-of-paragraph links › Can insert text after an end-of-paragraph link, via pasting plain text': {
        difference: 'Fails in Lexical 0.29.0 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 0 of 3 runs; Lexical\'s own 0.29.0 playground in Chrome 158 passes 2 of 3.',
        flaky: true
    },
    'Link attributes › Can add attributes with paste': {
        difference: 'Pasted links don\'t gain rel and target attributes.',
        initialCheck: 'not-applicable',
        evidence: 'The test turns on the playground\'s hasLinkAttributes option, which Koenig doesn\'t have. New in Lexical 0.22.0. Koenig passes 0 of 3 runs; Lexical\'s own 0.22.0 playground in Chrome 158 passes 3 of 3.'
    },
    'Links › Can backspace across a link and it deletes text, not the whole link': {
        difference: 'Fails in Lexical 0.29.0 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Lexical tags the test @flaky. Koenig passes 1 of 3 runs; Lexical\'s own 0.25.0 playground in Chrome 158 passes 0 of 3. Koenig\'s failing runs time out. Firefox, which the test was written for, passes the same Backspace in Koenig at 0.25.0. At 0.29.0: Koenig passes 1 of 3 runs; Lexical\'s own 0.29.0 playground in Chrome 158 passes 0 of 3.',
        flaky: true
    }
} satisfies Expectations;
