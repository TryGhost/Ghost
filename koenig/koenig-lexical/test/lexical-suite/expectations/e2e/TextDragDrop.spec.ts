import type {Expectations} from '../../adapter/expectations.ts';

export default {
    'Text drag and drop › moves a selected word forward within the same block (rich text)': {
        difference: 'Dropping the dragged word leaves the text as it was.',
        initialCheck: 'likely-intentional',
        evidence: 'Koenig\'s DragDropPastePlugin inserts dropped HTML at the editor\'s selection rather than where it is dropped, as the mobiledoc editor did, so the selected word goes back where it was. New in Lexical 0.45.0. Koenig passes 0 of 3 runs; Lexical\'s own 0.45.0 playground in Chrome 158 passes 3 of 3.'
    },
    'Text drag and drop › moves a selected word backward within the same block (rich text)': {
        difference: 'Dropping the dragged word leaves the text as it was.',
        initialCheck: 'likely-intentional',
        evidence: 'Koenig\'s DragDropPastePlugin inserts dropped HTML at the editor\'s selection rather than where it is dropped, as the mobiledoc editor did, so the selected word goes back where it was. New in Lexical 0.45.0. Koenig passes 0 of 3 runs; Lexical\'s own 0.45.0 playground in Chrome 158 passes 3 of 3.'
    },
    'Text drag and drop › dropping inside the source range is a no-op (rich text)': {
        difference: 'Koenig cancels dragover over text, which the test checks it doesn\'t.',
        initialCheck: 'likely-intentional',
        evidence: 'Koenig\'s DragDropPastePlugin cancels dragover so the caret stays where it was, and inserts dropped text and HTML at that caret rather than where it is dropped, as the mobiledoc editor did. New in Lexical 0.49. Koenig passes 0 of 3 runs at 0.49.0; the playground at 0.49.0 wasn\'t run. At 0.51.0 Koenig passes 0 of 3 runs and Lexical\'s own 0.51.0 playground in Chrome 158 passes 3 of 3.'
    }
} satisfies Expectations;
