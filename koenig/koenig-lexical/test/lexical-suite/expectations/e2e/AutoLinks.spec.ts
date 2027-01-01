import type {Expectations} from '../../adapter/expectations.ts';

export default {
    'Auto Links › Can convert url-like text into links': {
        difference: 'URLs typed into the editor stay plain text.',
        initialCheck: 'likely-intentional',
        verdict: 'intentional',
        evidence: 'Koenig doesn\'t register Lexical\'s AutoLinkPlugin. Koenig passes 0 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 3 of 3.'
    },
    'Auto Links › Can destruct links if add non-spacing text in front or right after it': {
        difference: 'URLs typed into the editor stay plain text.',
        initialCheck: 'likely-intentional',
        evidence: 'Koenig passes 0 of 3 runs; Lexical\'s own 0.29.0 playground in Chrome 158 passes 0 of 3. At 0.38.2: Lexical\'s playground passes it, so it is no longer a Lexical failure. Koenig doesn\'t register Lexical\'s AutoLinkPlugin, as for "Can convert url-like text into links". Koenig passes 0 of 3 runs; Lexical\'s own 0.38.2 playground in Chrome 158 passes 3 of 3.'
    },
    'Auto Links › Can create link when pasting text with urls': {
        difference: 'Pasted text links fewer URLs than the playground does.',
        initialCheck: 'likely-intentional',
        verdict: 'intentional',
        evidence: 'Koenig renders pasted plain text as markdown (MarkdownPastePlugin), whose link detection differs from Lexical\'s AutoLinkPlugin. Koenig passes 0 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 3 of 3.'
    },
    'Auto Links › Can create links when pasting text with multiple autolinks in a row separated by non-alphanumeric characters, but not whitespaces': {
        difference: 'Pasted text links fewer URLs than the playground does.',
        initialCheck: 'likely-intentional',
        verdict: 'intentional',
        evidence: 'Koenig renders pasted plain text as markdown (MarkdownPastePlugin), whose link detection differs from Lexical\'s AutoLinkPlugin. Koenig passes 0 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 3 of 3.'
    },
    'Auto Links › Handles autolink following an invalid autolink': {
        difference: 'URLs typed into the editor stay plain text.',
        initialCheck: 'likely-intentional',
        verdict: 'intentional',
        evidence: 'Koenig doesn\'t register Lexical\'s AutoLinkPlugin. Koenig passes 0 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 3 of 3.'
    },
    'Auto Links › Can convert url-like text with formatting into links': {
        difference: 'URLs typed into the editor stay plain text.',
        initialCheck: 'likely-intentional',
        evidence: 'Koenig passes 0 of 3 runs; Lexical\'s own 0.29.0 playground in Chrome 158 passes 0 of 3. At 0.38.2: Lexical\'s playground passes it, so it is no longer a Lexical failure. Koenig doesn\'t register Lexical\'s AutoLinkPlugin, as for "Can convert url-like text into links". Koenig passes 0 of 3 runs; Lexical\'s own 0.38.2 playground in Chrome 158 passes 3 of 3.'
    },
    'Auto Links › Can convert url-like text into links for email': {
        difference: 'Email addresses typed into the editor stay plain text.',
        initialCheck: 'likely-intentional',
        evidence: 'Koenig doesn\'t register Lexical\'s AutoLinkPlugin, as for "Can convert url-like text into links". Koenig passes 0 of 3 runs; Lexical\'s own 0.17.1 playground in Chrome 158 passes 3 of 3.'
    },
    'Auto Links › Can create link for email when pasting text with urls': {
        difference: 'A pasted www. address without a scheme stays plain text.',
        initialCheck: 'likely-intentional',
        evidence: 'The email addresses become mailto: links since sanitizeHtml allows mailto: URLs. Koenig renders pasted plain text as markdown (MarkdownPastePlugin), and kg-markdown-html-renderer turns off markdown-it\'s fuzzyLink, so only URLs with a scheme are linked, as for "Can create link when pasting text with urls". Koenig passes 0 of 5 runs; Lexical\'s own 0.17.1 playground in Chrome 158 passes 3 of 3.'
    },
    'Auto Links › Handles autolink following an invalid autolink to email': {
        difference: 'Email addresses typed into the editor stay plain text.',
        initialCheck: 'likely-intentional',
        evidence: 'Koenig doesn\'t register Lexical\'s AutoLinkPlugin, as for "Can convert url-like text into links". Koenig passes 0 of 3 runs; Lexical\'s own 0.17.1 playground in Chrome 158 passes 3 of 3.'
    },
    'Auto Links › Can convert url-like text with styles into links': {
        difference: 'The test changes the font size, which Koenig doesn\'t support.',
        initialCheck: 'not-applicable',
        evidence: 'The adapter has no Koenig equivalent for the playground\'s font size buttons. Koenig passes 0 of 3 runs; Lexical\'s own 0.17.1 playground in Chrome 158 passes 3 of 3.'
    },
    'Auto Links › Can unlink the autolink and then make it link again': {
        difference: 'URLs typed into the editor stay plain text.',
        initialCheck: 'likely-intentional',
        evidence: 'Koenig doesn\'t register Lexical\'s AutoLinkPlugin, as for "Can convert url-like text into links". Koenig passes 0 of 3 runs; Lexical\'s own 0.17.1 playground in Chrome 158 passes 3 of 3.'
    },
    'Auto Links › Unlinked autolink is preserved when adding punctuation before or after it': {
        difference: 'URLs typed into the editor stay plain text.',
        initialCheck: 'likely-intentional',
        evidence: 'Koenig doesn\'t register Lexical\'s AutoLinkPlugin, as for "Can convert url-like text into links". New in Lexical 0.45.0. Koenig passes 0 of 3 runs; Lexical\'s own 0.45.0 playground in Chrome 158 passes 3 of 3.'
    },
    'Auto Links › Adding an invalid character will destruct an unlinked autolink': {
        difference: 'URLs typed into the editor stay plain text.',
        initialCheck: 'likely-intentional',
        evidence: 'Koenig doesn\'t register Lexical\'s AutoLinkPlugin, as for "Can convert url-like text into links". New in Lexical 0.45.0. Koenig passes 0 of 3 runs; Lexical\'s own 0.45.0 playground in Chrome 158 passes 3 of 3.'
    },
    'Auto Links › Adding an emoji inside an unlinked autolink will destruct it': {
        difference: 'URLs typed into the editor stay plain text.',
        initialCheck: 'likely-intentional',
        evidence: 'Koenig doesn\'t register Lexical\'s AutoLinkPlugin, as for "Can convert url-like text into links". New in Lexical 0.45.0. Koenig passes 0 of 3 runs; Lexical\'s own 0.45.0 playground in Chrome 158 passes 3 of 3.'
    },
    'Auto Links › Pressing Enter inside an AutoLinkNode does not insert extra paragraph': {
        difference: 'URLs typed into the editor stay plain text.',
        initialCheck: 'likely-intentional',
        evidence: 'Koenig doesn\'t register Lexical\'s AutoLinkPlugin, as for "Can convert url-like text into links". New in Lexical 0.45.0. Koenig passes 0 of 3 runs; Lexical\'s own 0.45.0 playground in Chrome 158 passes 3 of 3.'
    }
} satisfies Expectations;
