import type {Expectations} from '../../adapter/expectations.ts';

export default {
    'Identation › Can create content and indent and outdent it all': {
        difference: 'Uses the playground action ".toolbar-item.alignment", which the adapter can\'t reproduce: playground UI.',
        initialCheck: 'not-applicable'
    },
    'Identation › Can only indent paragraph until the max depth': {
        difference: 'Uses the playground action "selectFromAlignDropdown", which the adapter can\'t reproduce: Koenig has no equivalent.',
        initialCheck: 'not-applicable'
    },
    'Identation › Can only indent until the max depth when list is empty': {
        difference: 'Uses the playground action "selectFromAlignDropdown", which the adapter can\'t reproduce: Koenig has no equivalent.',
        initialCheck: 'not-applicable'
    },
    'Identation › Can only indent until the max depth when list has content': {
        difference: 'Uses the playground action "selectFromAlignDropdown", which the adapter can\'t reproduce: Koenig has no equivalent.',
        initialCheck: 'not-applicable'
    },
    'Identation › Can only indent until the max depth a list with nested lists': {
        difference: 'Uses the playground action "selectFromAlignDropdown", which the adapter can\'t reproduce: Koenig has no equivalent.',
        initialCheck: 'not-applicable'
    },
    'Identation › Cannot have negative indents (#7410)': {
        difference: 'Uses the playground action "selectFromAlignDropdown", which the adapter can\'t reproduce: Koenig has no equivalent.',
        initialCheck: 'not-applicable'
    }
} satisfies Expectations;
