import type {Expectations} from '../../adapter/expectations.ts';

export default {
    'Auto scroll while typing › Can auto scroll if content editable element is scrollable': {
        difference: 'The test makes a playground element scrollable, and Koenig\'s demo doesn\'t have that element.',
        initialCheck: 'harness',
        evidence: 'Koenig passes 0 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 3 of 3.'
    },
    'Auto scroll while typing › Can auto scroll if parent element is scrollable': {
        difference: 'The test makes a playground element scrollable, and Koenig\'s demo doesn\'t have that element.',
        initialCheck: 'harness',
        evidence: 'Koenig passes 0 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 3 of 3.'
    },
    'Auto scroll respects mobile visual viewport › Pressing Enter scrolls new caret above the on-screen keyboard': {
        difference: 'After Enter the caret stays under the stand-in for the on-screen keyboard.',
        initialCheck: 'harness',
        evidence: 'From 0.45 Lexical scrolls the caret above an on-screen keyboard by comparing it with the visual viewport (facebook/lexical#8486), but only when the page itself scrolls. Koenig\'s demo, like Admin, scrolls the editor inside an element of its own, which Lexical compares with the element\'s full height. New in Lexical 0.45.0. Koenig passes 0 of 3 runs; Lexical\'s own 0.45.0 playground in Chrome 158 passes 3 of 3.'
    }
} satisfies Expectations;
