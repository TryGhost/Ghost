import type {Expectations} from '../../adapter/expectations.ts';

export default {
    'Composition › IME › Can type Hiragana via IME between emojis': {
        difference: 'Typing ":)" stays as text. The playground turns it into an emoji.',
        initialCheck: 'not-applicable',
        evidence: 'The playground\'s EmojisPlugin does the conversion; Koenig has no emoticon replacement. Koenig passes 0 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 3 of 3.'
    },
    'Composition › IME › Can type Hiragana via IME at the end of a mention': {
        difference: 'Uses the playground action "#typeahead-menu ul li", which the adapter can\'t reproduce: playground UI.',
        initialCheck: 'not-applicable'
    },
    'Composition › IME › Can type Hiragana via IME part way through a mention': {
        difference: 'Uses the playground action "#typeahead-menu ul li", which the adapter can\'t reproduce: playground UI.',
        initialCheck: 'not-applicable'
    },
    'Composition › IME › Typing after mention with IME should not break it': {
        difference: 'Uses the playground action "#typeahead-menu ul li", which the adapter can\'t reproduce: playground UI.',
        initialCheck: 'not-applicable'
    },
    'Composition › IME › Can type Hiragana via IME with hashtags': {
        difference: 'Text such as "#foobar" stays plain text. The playground makes it a hashtag node.',
        initialCheck: 'not-applicable',
        evidence: 'The playground\'s HashtagPlugin makes the nodes; Koenig has no hashtags. Koenig passes 0 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 3 of 3.'
    },
    'Composition › IME › Floating toolbar should not be displayed when using IME': {
        difference: 'The test checks the playground\'s own toolbar, which Koenig doesn\'t have.',
        initialCheck: 'harness',
        evidence: 'Koenig passes 0 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 3 of 3.'
    },
    'Composition › IME › Typeahead menu should not close during IME composition': {
        difference: 'Uses the playground action "#typeahead-menu ul li", which the adapter can\'t reproduce: playground UI.',
        initialCheck: 'not-applicable'
    }
} satisfies Expectations;
