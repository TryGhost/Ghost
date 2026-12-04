import type {Expectations} from '../../adapter/expectations.ts';

export default {
    'Selection › keeps single active selection for nested editors': {
        difference: 'Uses the playground action "insertSampleImage", which the adapter can\'t reproduce: Koenig has no equivalent.',
        initialCheck: 'not-applicable'
    },
    'Selection › can wrap post-linebreak nodes into new element': {
        difference: 'Uses the playground action "format dropdown .code", which the adapter can\'t reproduce: Koenig has no shortcut for a code block.',
        initialCheck: 'not-applicable'
    },
    'Selection › Can select all with node selection': {
        difference: 'Uses the playground action "insertSampleImage", which the adapter can\'t reproduce: Koenig has no equivalent.',
        initialCheck: 'not-applicable'
    },
    'Selection › Can delete forward a Collapsible': {
        difference: 'Uses the playground action "insertCollapsible", which the adapter can\'t reproduce: Koenig has no equivalent.',
        initialCheck: 'not-applicable'
    },
    'Selection › Can delete forward a Table': {
        difference: 'Uses the playground action "insertTable", which the adapter can\'t reproduce: Koenig has no equivalent.',
        initialCheck: 'not-applicable'
    },
    'Selection › Can delete sibling elements forward': {
        difference: 'Fails in Lexical 0.13.1 itself in current Chrome.',
        initialCheck: 'lexical-bug',
        evidence: 'Koenig passes 0 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 0 of 3.',
        flaky: true
    },
    'Selection › Can adjust tripple click selection': {
        difference: 'Uses the playground action ".dropdown .item:has(.icon.h1)", which the adapter can\'t reproduce: markdown shortcuts only change an empty block.',
        initialCheck: 'harness'
    },
    'Selection › Select all from Node selection #4658': {
        difference: 'Uses the playground action "insertYouTubeEmbed", which the adapter can\'t reproduce: Koenig has no equivalent.',
        initialCheck: 'not-applicable'
    },
    'Selection › Select all (DecoratorNode at start) #4670': {
        difference: 'Uses the playground action "insertYouTubeEmbed", which the adapter can\'t reproduce: Koenig has no equivalent.',
        initialCheck: 'not-applicable'
    },
    'Selection › Can use block controls on selections including decorator nodes #5371': {
        difference: 'Uses the playground action "insertHorizontalRule", which the adapter can\'t reproduce: Koenig\'s "---" shortcut only works in an empty block.',
        initialCheck: 'harness'
    }
} satisfies Expectations;
