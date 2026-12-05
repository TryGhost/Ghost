import type {Expectations} from '../../../../adapter/expectations.ts';

export default {
    'CopyAndPaste › Basic copy + paste': {
        difference: 'Fails in Lexical 0.29.0 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 0 of 3 runs; Lexical\'s own 0.29.0 playground in Chrome 158 passes 1 of 3.',
        flaky: true
    },
    'CopyAndPaste › Copy and paste heading': {
        difference: 'Fails in Lexical 0.29.0 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 0 of 3 runs; Lexical\'s own 0.29.0 playground in Chrome 158 passes 0 of 3.',
        flaky: true
    },
    'CopyAndPaste › Copy and paste between sections': {
        difference: 'Text such as "#foobar" stays plain text. The playground makes it a hashtag node.',
        initialCheck: 'not-applicable',
        evidence: 'The playground\'s HashtagPlugin makes the nodes; Koenig has no hashtags. Koenig passes 0 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 3 of 3.'
    },
    'CopyAndPaste › Copy and paste an inline element into a leaf node': {
        difference: 'Fails in Lexical 0.29.0 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 3 of 3 runs; Lexical\'s own 0.25.0 playground in Chrome 158 passes 0 of 3. Alone: Koenig passes 0 of 10. At 0.29.0: Koenig passes 3 of 3 runs; Lexical\'s own 0.29.0 playground in Chrome 158 passes 0 of 3. Alone: Koenig passes 0 of 10.',
        flaky: true
    },
    'CopyAndPaste › Copy + paste multi-line plain text into rich text produces separate paragraphs': {
        difference: 'Pasting two lines of plain text into a heading keeps both lines in the heading, joined by a line break, instead of starting a paragraph for the second line.',
        initialCheck: 'likely-intentional',
        verdict: 'intentional',
        evidence: 'Koenig renders pasted plain text as markdown (MarkdownPastePlugin), where a single line break doesn\'t end a paragraph. Koenig passes 0 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 3 of 3.'
    },
    'CopyAndPaste › Pasting a decorator node on a blank line inserts before the line': {
        difference: 'Uses the playground action "insertYouTubeEmbed", which the adapter can\'t reproduce: Koenig has no equivalent.',
        initialCheck: 'not-applicable'
    }
} satisfies Expectations;
