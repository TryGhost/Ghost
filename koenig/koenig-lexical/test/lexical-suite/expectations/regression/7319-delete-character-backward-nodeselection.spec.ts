import type {Expectations} from '../../adapter/expectations.ts';

export default {
    'Regression tests for #7319 › deleteCharacter after hr with RangeSelection': {
        difference: 'Koenig\'s divider is a card, so an element wraps each hr, and Koenig draws no block cursor after the last one.',
        initialCheck: 'likely-intentional',
        evidence: 'Pasted <hr> becomes Koenig\'s HorizontalRuleNode, a card whose DOM wraps the hr, and the test fails on its first check, before any deletion. Deleting a selected card with each delete key is covered by card-behaviour\'s "delete keys with a selected card" tests. New in Lexical 0.29.0. Koenig passes 0 of 3 runs; Lexical\'s own 0.29.0 playground in Chrome 158 passes 3 of 3.'
    },
    'Regression tests for #7319 › deleteCharacter after hr with NodeSelection': {
        difference: 'Koenig\'s divider is a card, so an element wraps each hr, and Koenig draws no block cursor after the last one.',
        initialCheck: 'likely-intentional',
        evidence: 'Pasted <hr> becomes Koenig\'s HorizontalRuleNode, a card whose DOM wraps the hr, and the test fails on its first check, before any deletion. Deleting a selected card with each delete key is covered by card-behaviour\'s "delete keys with a selected card" tests. New in Lexical 0.29.0. Koenig passes 0 of 3 runs; Lexical\'s own 0.29.0 playground in Chrome 158 passes 3 of 3.'
    }
} satisfies Expectations;
