import type {Expectations} from '../../adapter/expectations.ts';

export default {
    'Auto Links › Can convert url-like text into links': {
        difference: 'URLs typed into the editor stay plain text.',
        initialCheck: 'likely-intentional',
        verdict: 'intentional',
        evidence: 'Koenig doesn\'t register Lexical\'s AutoLinkPlugin. Koenig passes 0 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 3 of 3.'
    },
    'Auto Links › Can destruct links if add non-spacing text in front or right after it': {
        difference: 'Fails in Lexical 0.17.1 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 0 of 3 runs; Lexical\'s own 0.17.1 playground in Chrome 158 passes 1 of 3.',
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
        difference: 'Fails in Lexical 0.17.1 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 0 of 3 runs; Lexical\'s own 0.17.1 playground in Chrome 158 passes 0 of 3.',
        flaky: true
    },
    'Auto Links › Can convert url-like text into links for email': {
        difference: 'Email addresses typed into the editor stay plain text.',
        initialCheck: 'likely-intentional',
        evidence: 'Koenig doesn\'t register Lexical\'s AutoLinkPlugin, as for "Can convert url-like text into links". Koenig passes 0 of 3 runs; Lexical\'s own 0.17.1 playground in Chrome 158 passes 3 of 3.'
    },
    'Auto Links › Can create link for email when pasting text with urls': {
        difference: 'Pasted email addresses become links with an empty href instead of mailto: links.',
        initialCheck: 'likely-koenig-bug',
        evidence: 'Koenig\'s MarkdownPastePlugin renders pasted plain text with kg-markdown-html-renderer, which links email addresses with mailto: URLs, and then sanitizeHtml, whose ALLOWED_URI_REGEXP allows only http(s):, / and blob: URLs, so DOMPurify drops the href. Koenig passes 0 of 3 runs; Lexical\'s own 0.17.1 playground in Chrome 158 passes 3 of 3.'
    },
    'Auto Links › Handles multiple autolinks in a row': {
        difference: 'A pasted email address becomes a link with an empty href instead of a mailto: link.',
        initialCheck: 'likely-koenig-bug',
        evidence: 'Lexical 0.17.1 added an email address to this test, which passed at 0.13.1. Koenig\'s MarkdownPastePlugin renders pasted plain text with kg-markdown-html-renderer, which links email addresses with mailto: URLs, and then sanitizeHtml, whose ALLOWED_URI_REGEXP allows only http(s):, / and blob: URLs, so DOMPurify drops the href. Koenig passes 0 of 3 runs; Lexical\'s own 0.17.1 playground in Chrome 158 passes 3 of 3.'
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
    'Auto Links › Can convert URLs into links': {
        difference: 'URLs typed into the editor stay plain text.',
        initialCheck: 'likely-intentional',
        evidence: 'Koenig doesn\'t register Lexical\'s AutoLinkPlugin, as for "Can convert url-like text into links". Koenig passes 0 of 3 runs; Lexical\'s own 0.17.1 playground in Chrome 158 passes 3 of 3.'
    },
    'Auto Links › Can convert URLs into email links': {
        difference: 'Email addresses typed into the editor stay plain text.',
        initialCheck: 'likely-intentional',
        evidence: 'Koenig doesn\'t register Lexical\'s AutoLinkPlugin, as for "Can convert url-like text into links". Koenig passes 0 of 3 runs; Lexical\'s own 0.17.1 playground in Chrome 158 passes 3 of 3.'
    },
    'Auto Links › Can unlink the autolink and then make it link again': {
        difference: 'URLs typed into the editor stay plain text.',
        initialCheck: 'likely-intentional',
        evidence: 'Koenig doesn\'t register Lexical\'s AutoLinkPlugin, as for "Can convert url-like text into links". Koenig passes 0 of 3 runs; Lexical\'s own 0.17.1 playground in Chrome 158 passes 3 of 3.'
    }
} satisfies Expectations;
