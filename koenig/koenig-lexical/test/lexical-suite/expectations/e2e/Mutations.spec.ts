import type {Expectations} from '../../adapter/expectations.ts';

export default {
    'Mutations › Can restore the DOM to the editor state state': {
        difference: 'Text such as "#foobar" stays plain text. The playground makes it a hashtag node.',
        initialCheck: 'not-applicable',
        evidence: 'The playground\'s HashtagPlugin makes the nodes; Koenig has no hashtags. Koenig passes 0 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 3 of 3.'
    }
} satisfies Expectations;
