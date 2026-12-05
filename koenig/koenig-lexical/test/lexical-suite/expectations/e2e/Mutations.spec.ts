import type {Expectations} from '../../adapter/expectations.ts';

export default {
    'Mutations › Can restore the DOM to the editor state state': {
        difference: 'Text such as "#foobar" stays plain text. The playground makes it a hashtag node.',
        initialCheck: 'not-applicable',
        evidence: 'The playground\'s HashtagPlugin makes the nodes; Koenig has no hashtags. Koenig passes 0 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 3 of 3.'
    },
    'Mutations › Text mutation observers also manage the selection': {
        difference: 'The text node\'s type is "extended-text" instead of "text".',
        initialCheck: 'likely-intentional',
        evidence: 'Koenig replaces Lexical\'s TextNode with ExtendedTextNode (kg-default-nodes), and the test, new in 0.38.2, checks the node\'s type. Koenig passes 0 of 3 runs; Lexical\'s own 0.38.2 playground in Chrome 158 passes 3 of 3.'
    }
} satisfies Expectations;
