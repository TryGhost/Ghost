import type {Expectations} from '../../adapter/expectations.ts';

export default {
    'Links › Can convert a text node into a link': {
        difference: 'After the link\'s URL is changed, Koenig puts the caret at the end of the link instead of keeping the link\'s text selected.',
        initialCheck: 'likely-intentional',
        evidence: 'Koenig\'s LinkActionToolbar collapses the selection after updating a link, with the comment "remove selection to avoid format menu popup". Koenig passes 0 of 5 runs.'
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
    'Links › Inserting text either side of links › Inserting text before links › Mid-paragraph links › Can insert text before a mid-paragraph link, via pasting Lexical text': {
        difference: 'The pasted x is missing.',
        initialCheck: 'harness',
        evidence: 'Koenig passes 0 of 3 runs; Lexical\'s own 0.29.0 playground in Chrome 158 passes 1 of 3. At 0.38.2: Lexical\'s playground passes it, so it is no longer a Lexical failure. The test pastes Lexical\'s clipboard format in the playground\'s namespace, and Lexical only reads its own format from an editor with the same namespace, which Koenig\'s ("KoenigEditor") isn\'t. Koenig passes 0 of 3 runs; Lexical\'s own 0.38.2 playground in Chrome 158 passes 3 of 3. At 0.45.0, with Lexical\'s 50 ms pause between actions: Koenig passes 0 of 3 runs; Lexical\'s own 0.45.0 playground in Chrome 158 passes 3 of 3. At 0.51.0: Koenig passes 0 of 3 runs; Lexical\'s own 0.51.0 playground in Chrome 158 passes 3 of 3.',
        flaky: true
    },
    'Link attributes › Can add attributes with paste': {
        difference: 'Pasted links don\'t gain rel and target attributes.',
        initialCheck: 'not-applicable',
        evidence: 'The test turns on the playground\'s hasLinkAttributes option, which Koenig doesn\'t have. New in Lexical 0.22.0. Koenig passes 0 of 3 runs; Lexical\'s own 0.22.0 playground in Chrome 158 passes 3 of 3.'
    },
    'Links › Can add, edit and remove links on images': {
        difference: 'Uses the playground action "insertSampleImage", which the adapter can\'t reproduce: Koenig has no equivalent.',
        initialCheck: 'not-applicable'
    },
    'Links › Can add, edit and remove links on multiple selected images': {
        difference: 'Uses the playground action "insertSampleImage", which the adapter can\'t reproduce: Koenig has no equivalent.',
        initialCheck: 'not-applicable'
    },
    'Links › Inserting text either side of links › Inserting text before links › Start-of-paragraph links › Can insert text before a start-of-paragraph link, via pasting Lexical text': {
        difference: 'The pasted x is missing.',
        initialCheck: 'harness',
        evidence: 'The test pastes Lexical\'s clipboard format in the playground\'s namespace, and Lexical only reads its own format from an editor with the same namespace, which Koenig\'s ("KoenigEditor") isn\'t. Upstream skipped it until 0.49. Koenig passes 0 of 3 runs at 0.49.0.'
    },
    'Links › Inserting text either side of links › Inserting text before links › End-of-paragraph links › Can insert text before an end-of-paragraph link, via pasting Lexical text': {
        difference: 'The pasted x is missing.',
        initialCheck: 'harness',
        evidence: 'The test pastes Lexical\'s clipboard format in the playground\'s namespace, and Lexical only reads its own format from an editor with the same namespace, which Koenig\'s ("KoenigEditor") isn\'t. Upstream skipped it until 0.49. Koenig passes 0 of 3 runs at 0.49.0.'
    },
    'Links › Inserting text either side of links › Inserting text after links › Start-of-paragraph links › Can insert text after a start-of-paragraph link, via pasting Lexical text': {
        difference: 'The pasted x is missing.',
        initialCheck: 'harness',
        evidence: 'The test pastes Lexical\'s clipboard format in the playground\'s namespace, and Lexical only reads its own format from an editor with the same namespace, which Koenig\'s ("KoenigEditor") isn\'t. Upstream skipped it until 0.49. Koenig passes 0 of 3 runs at 0.49.0.'
    },
    'Links › Inserting text either side of links › Inserting text after links › Mid-paragraph links › Can insert text after a mid-paragraph link, via pasting Lexical text': {
        difference: 'The pasted x is missing.',
        initialCheck: 'harness',
        evidence: 'The test pastes Lexical\'s clipboard format in the playground\'s namespace, and Lexical only reads its own format from an editor with the same namespace, which Koenig\'s ("KoenigEditor") isn\'t. Upstream skipped it until 0.49. Koenig passes 0 of 3 runs at 0.49.0.'
    },
    'Links › Inserting text either side of links › Inserting text after links › End-of-paragraph links › Can insert text after an end-of-paragraph link, via pasting Lexical text': {
        difference: 'The pasted x is missing.',
        initialCheck: 'harness',
        evidence: 'The test pastes Lexical\'s clipboard format in the playground\'s namespace, and Lexical only reads its own format from an editor with the same namespace, which Koenig\'s ("KoenigEditor") isn\'t. Upstream skipped it until 0.49. Koenig passes 0 of 3 runs at 0.49.0.'
    }
} satisfies Expectations;
