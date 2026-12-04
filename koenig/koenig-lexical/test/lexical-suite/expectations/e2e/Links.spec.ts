import type {Expectations} from '../../adapter/expectations.ts';

export default {
    'Links › Can convert a text node into a link': {
        difference: 'Uses the playground action ".link-edit", which the adapter can\'t reproduce: playground UI.',
        initialCheck: 'harness'
    },
    'Links › Can convert multi-formatted text into a link (backward)': {
        difference: 'Uses the playground action ".link-edit", which the adapter can\'t reproduce: playground UI.',
        initialCheck: 'harness'
    },
    'Links › Can convert multi-formatted text into a link (forward)': {
        difference: 'Uses the playground action ".link-edit", which the adapter can\'t reproduce: playground UI.',
        initialCheck: 'harness'
    },
    'Links › Can create a link with some text after, insert paragraph, then backspace, it should merge correctly': {
        difference: 'Fails in Lexical 0.13.1 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 0 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 0 of 3.',
        flaky: true
    },
    'Links › Can create a link then replace it with plain text': {
        difference: 'Fails in Lexical 0.13.1 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 4 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 1 of 3.',
        flaky: true
    },
    'Links › Can create a link then replace it with plain text #2': {
        difference: 'Fails in Lexical 0.13.1 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 4 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 2 of 3.',
        flaky: true
    },
    'Links › Can create a link then partly replace it with plain text': {
        difference: 'Fails in some runs in Koenig. The edit sometimes lands where the caret was before the last keyboard move.',
        initialCheck: 'likely-koenig-bug',
        evidence: 'Possibly the stale-selection bug Lexical fixed in 0.50.0, hit more often because Koenig does more work per update. Not investigated yet. Koenig passes 4 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 3 of 3.',
        flaky: true
    },
    'Links › It can insert text inside a link after a formatted text node': {
        difference: 'Fails in Lexical 0.13.1 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 1 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 2 of 3.',
        flaky: true
    },
    'Links › It can insert text inside a link before a formatted text node': {
        difference: 'Fails in Lexical 0.13.1 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 2 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 1 of 3.',
        flaky: true
    },
    'Links › Can edit link with collapsed selection': {
        difference: 'Uses the playground action ".link-edit", which the adapter can\'t reproduce: playground UI.',
        initialCheck: 'harness'
    },
    'Links › Can delete text up to a link and then add text after': {
        difference: 'Fails in Lexical 0.13.1 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 2 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 1 of 3.',
        flaky: true
    },
    'Links › Can convert part of a text node into a link with forwards selection': {
        difference: 'After linking, the selection points into the link\'s text instead of at the link element.',
        initialCheck: 'harness',
        evidence: 'Koenig\'s link input leaves the caret at the end of the link, so the adapter restores the selection as text offsets, which land in text nodes. Koenig passes 0 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 3 of 3.'
    },
    'Links › Can convert part of a text node into a link with backwards selection': {
        difference: 'Uses the playground action ".link-edit", which the adapter can\'t reproduce: playground UI.',
        initialCheck: 'harness'
    },
    'Links › Can convert part of a text node into a link and change block type': {
        difference: 'Uses the playground action ".dropdown .icon.h1", which the adapter can\'t reproduce: markdown shortcuts only change an empty block.',
        initialCheck: 'harness'
    },
    'Links › Can handle pressing Enter inside a Link': {
        difference: 'Fails in Lexical 0.13.1 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 0 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 0 of 3.',
        flaky: true
    },
    'Links › Can handle pressing Enter inside a Link containing multiple TextNodes': {
        difference: 'Fails in Lexical 0.13.1 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 0 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 0 of 3.',
        flaky: true
    },
    'Links › Can handle pressing Enter at the beginning of a Link': {
        difference: 'Fails in Lexical 0.13.1 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 2 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 2 of 3.',
        flaky: true
    },
    'Links › Inserting text either side of links › Inserting text before links › Start-of-paragraph links › Can insert text before a start-of-paragraph link, via pasting plain text': {
        difference: 'Fails in Lexical 0.13.1 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 1 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 0 of 3.',
        flaky: true
    },
    'Links › Inserting text either side of links › Inserting text before links › Mid-paragraph links › Can insert text before a mid-paragraph link, via typing': {
        difference: 'Fails in Lexical 0.13.1 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 1 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 1 of 3.',
        flaky: true
    },
    'Links › Inserting text either side of links › Inserting text before links › Mid-paragraph links › Can insert text before a mid-paragraph link, via pasting plain text': {
        difference: 'Fails in Lexical 0.13.1 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 1 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 2 of 3.',
        flaky: true
    },
    'Links › Inserting text either side of links › Inserting text before links › Mid-paragraph links › Can insert text before a mid-paragraph link, via pasting HTML': {
        difference: 'Fails in Lexical 0.13.1 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 1 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 1 of 3.',
        flaky: true
    },
    'Links › Inserting text either side of links › Inserting text before links › Mid-paragraph links › Can insert text before a mid-paragraph link, via pasting Lexical text': {
        difference: 'Fails in Lexical 0.13.1 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 0 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 2 of 3.',
        flaky: true
    },
    'Links › Inserting text either side of links › Inserting text before links › End-of-paragraph links › Can insert text before an end-of-paragraph link, via pasting plain text': {
        difference: 'Fails in Lexical 0.13.1 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 1 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 1 of 3.',
        flaky: true
    },
    'Links › Inserting text either side of links › Inserting text after links › Start-of-paragraph links › Can insert text after a start-of-paragraph link, via pasting plain text': {
        difference: 'Fails in Lexical 0.13.1 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 0 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 1 of 3.',
        flaky: true
    },
    'Links › Inserting text either side of links › Inserting text after links › Mid-paragraph links › Can insert text after a mid-paragraph link, via typing': {
        difference: 'Fails in Lexical 0.13.1 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 5 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 1 of 3.',
        flaky: true
    },
    'Links › Inserting text either side of links › Inserting text after links › Mid-paragraph links › Can insert text after a mid-paragraph link, via pasting plain text': {
        difference: 'Fails in Lexical 0.13.1 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 1 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 0 of 3.',
        flaky: true
    },
    'Links › Inserting text either side of links › Inserting text after links › End-of-paragraph links › Can insert text after an end-of-paragraph link, via pasting plain text': {
        difference: 'Fails in Lexical 0.13.1 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 3 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 1 of 3.',
        flaky: true
    }
} satisfies Expectations;
