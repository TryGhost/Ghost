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
    'Links › Inserting text either side of links › Inserting text after links › End-of-paragraph links › Can insert text after an end-of-paragraph link, via pasting Lexical text': {
        difference: 'The pasted x is missing.',
        initialCheck: 'harness',
        evidence: 'The test pastes Lexical\'s clipboard format in the playground\'s namespace, and Lexical only reads its own format from an editor with the same namespace, which Koenig\'s ("KoenigEditor") isn\'t. Upstream skipped it until 0.49. Koenig passes 0 of 3 runs at 0.49.0.'
    },
    'Links › Clicking a one-character link after text targets that link': {
        difference: 'Clicking the link shows no ".link-view" element, so the test stops before it edits or removes the link.',
        initialCheck: 'harness',
        evidence: 'The test reads the URL from the playground\'s floating link editor, which opens when the caret is in a link. Koenig shows a link\'s URL in a toolbar that opens when the pointer hovers over the link, and the adapter has no stand-in for the playground\'s element. New in Lexical 0.54.0. Koenig passes 0 of 3 runs; Lexical\'s own 0.54.0 playground in Chrome 158 passes 3 of 3.'
    },
    'Links › Clicking a one-character link after another link targets that link': {
        difference: 'Clicking the link shows no ".link-view" element, so the test stops before it edits or removes the link.',
        initialCheck: 'harness',
        evidence: 'The test reads the URL from the playground\'s floating link editor, which opens when the caret is in a link. Koenig shows a link\'s URL in a toolbar that opens when the pointer hovers over the link, and the adapter has no stand-in for the playground\'s element. New in Lexical 0.54.0. Koenig passes 0 of 3 runs; Lexical\'s own 0.54.0 playground in Chrome 158 passes 3 of 3.'
    },
    'Links › Dragging a selection out of the link URL input keeps extending it (#9940)': {
        difference: 'The point beside the link URL input that the test drags to is not over the editor, so the test stops at its check of the layout.',
        initialCheck: 'harness',
        evidence: 'The test drags from the playground\'s link URL input, which floats over the editor\'s text, to a point beside it that is still over the editor, and checks that the input keeps the drag (facebook/lexical#9940). Koenig\'s link input sits elsewhere, so that point isn\'t over Koenig\'s editor. New in Lexical 0.54.0. Koenig passes 0 of 3 runs; Lexical\'s own 0.54.0 playground in Chrome 158 passes 3 of 3.'
    }
} satisfies Expectations;
