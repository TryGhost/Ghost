import type {Expectations} from '../../../../adapter/expectations.ts';

export default {
    'HTML Links CopyAndPaste › Copy + paste an anchor element': {
        difference: 'Fails in Lexical 0.17.1 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 0 of 3 runs; Lexical\'s own 0.17.1 playground in Chrome 158 passes 1 of 3.',
        flaky: true
    },
    'HTML Links CopyAndPaste › Copy + paste in front of or after a link': {
        difference: 'Fails in Lexical 0.17.1 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 0 of 3 runs; Lexical\'s own 0.17.1 playground in Chrome 158 passes 2 of 3.',
        flaky: true
    },
    'HTML Links CopyAndPaste › Copy + paste link by selecting its (partial) content': {
        difference: 'Fails in Lexical 0.17.1 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 0 of 3 runs; Lexical\'s own 0.17.1 playground in Chrome 158 passes 1 of 3.',
        flaky: true
    },
    'HTML Links CopyAndPaste › Paste a link into text': {
        difference: 'Fails in Lexical 0.17.1 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 0 of 3 runs; Lexical\'s own 0.17.1 playground in Chrome 158 passes 1 of 3.',
        flaky: true
    },
    'HTML Links CopyAndPaste › Paste text into a link': {
        difference: 'Fails in Lexical 0.17.1 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 0 of 3 runs; Lexical\'s own 0.17.1 playground in Chrome 158 passes 0 of 3.',
        flaky: true
    },
    'HTML Links CopyAndPaste › Paste formatted text into a link': {
        difference: 'Fails in Lexical 0.17.1 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 1 of 3 runs; Lexical\'s own 0.17.1 playground in Chrome 158 passes 0 of 3.',
        flaky: true
    },
    'HTML Links CopyAndPaste › Paste a link into a link': {
        difference: 'Fails in Lexical 0.17.1 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 0 of 3 runs; Lexical\'s own 0.17.1 playground in Chrome 158 passes 0 of 3.',
        flaky: true
    },
    'HTML Links CopyAndPaste › Paste multiple blocks into a link': {
        difference: 'Fails in Lexical 0.17.1 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 1 of 3 runs; Lexical\'s own 0.17.1 playground in Chrome 158 passes 0 of 3.',
        flaky: true
    },
    'HTML Links CopyAndPaste › Copy + paste empty link #3193': {
        difference: 'Koenig drops the text-align: left that Lexical copies from the pasted HTML onto the paragraph and list items.',
        initialCheck: 'likely-intentional',
        evidence: 'Lexical 0.15 started copying a pasted block\'s text-align onto the blocks it creates, and Lexical 0.17.1\'s test expects it. kg-default-transforms\' registerDefaultTransforms strips alignment from paragraphs, headings, quotes and list items. Koenig passes 0 of 3 runs; Lexical\'s own 0.17.1 playground in Chrome 158 passes 3 of 3.'
    }
} satisfies Expectations;
