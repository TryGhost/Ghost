import type {Expectations} from '../../adapter/expectations.ts';

export default {
    'Auto Links › Can convert url-like text into links': {
        difference: 'URLs typed into the editor stay plain text.',
        initialCheck: 'likely-intentional',
        verdict: 'intentional',
        evidence: 'Koenig doesn\'t register Lexical\'s AutoLinkPlugin. Koenig passes 0 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 3 of 3.'
    },
    'Auto Links › Can destruct links if add non-spacing text in front or right after it': {
        difference: 'Fails in Lexical 0.13.1 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 0 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 2 of 3.',
        flaky: true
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
        difference: 'Fails in Lexical 0.13.1 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 0 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 0 of 3.',
        flaky: true
    }
} satisfies Expectations;
