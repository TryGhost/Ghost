import type {Expectations} from '../../../../adapter/expectations.ts';

export default {
    'CopyAndPaste › Copy and paste between sections': {
        difference: 'Text such as "#foobar" stays plain text. The playground makes it a hashtag node.',
        initialCheck: 'not-applicable',
        evidence: 'The playground\'s HashtagPlugin makes the nodes; Koenig has no hashtags. Koenig passes 0 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 3 of 3.'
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
    },
    'CopyAndPaste › Process font-size from content copied from Google Docs/MS Word': {
        difference: 'Pasted text keeps no font size.',
        initialCheck: 'not-applicable',
        evidence: 'The playground imports font sizes from pasted HTML with its own import config (parseAllowedFontSize, facebook/lexical#7719), and the test now expects them. Koenig doesn\'t keep font sizes. Koenig passes 0 of 3 runs; Lexical\'s own 0.38.2 playground in Chrome 158 passes 3 of 3.'
    },
    'CopyAndPaste › test font-size in pt and px both are processed correctly': {
        difference: 'Pasted text keeps no font size.',
        initialCheck: 'not-applicable',
        evidence: 'The playground imports font sizes from pasted HTML with its own import config (parseAllowedFontSize, facebook/lexical#7719), and the test now expects them. Koenig doesn\'t keep font sizes. Koenig passes 0 of 3 runs; Lexical\'s own 0.38.2 playground in Chrome 158 passes 3 of 3.'
    }
} satisfies Expectations;
