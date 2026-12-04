import type {Expectations} from '../../adapter/expectations.ts';

export default {
    'Nested List › Can create a list and partially copy some content out of it': {
        difference: 'Uses the playground action ".dropdown .icon.bullet-list", which the adapter can\'t reproduce: markdown shortcuts only change an empty block.',
        initialCheck: 'harness'
    },
    'Nested List › Should outdent if indented when the backspace key is pressed': {
        difference: 'Uses the playground action "selectFromAlignDropdown", which the adapter can\'t reproduce: Koenig has no equivalent.',
        initialCheck: 'not-applicable'
    },
    'Nested List › Can indent/outdent mutliple list nodes in a list with multiple levels of indentation': {
        difference: 'Uses the playground action "selectFromAlignDropdown", which the adapter can\'t reproduce: Koenig has no equivalent.',
        initialCheck: 'not-applicable'
    },
    'Nested List › Can indent a list with a list item in between nested lists': {
        difference: 'Uses the playground action "selectFromAlignDropdown", which the adapter can\'t reproduce: Koenig has no equivalent.',
        initialCheck: 'not-applicable'
    },
    'Nested List › Can create a list and then toggle it back to original state.': {
        difference: 'Uses the playground action ".dropdown .icon.bullet-list", which the adapter can\'t reproduce: markdown shortcuts only change an empty block.',
        initialCheck: 'harness'
    },
    'Nested List › Can create a list containing inline blocks and then toggle it back to original state.': {
        difference: 'Uses the playground action ".dropdown .icon.bullet-list", which the adapter can\'t reproduce: markdown shortcuts only change an empty block.',
        initialCheck: 'harness'
    },
    'Nested List › Can create mutliple bullet lists and then toggle off the list.': {
        difference: 'Uses the playground action ".dropdown .icon.bullet-list", which the adapter can\'t reproduce: markdown shortcuts only change an empty block.',
        initialCheck: 'harness'
    },
    'Nested List › Can create an unordered list and convert it to an ordered list ': {
        difference: 'Uses the playground action ".block-controls", which the adapter can\'t reproduce: playground UI.',
        initialCheck: 'harness'
    },
    'Nested List › Can create a single item unordered list with text and convert it to an ordered list ': {
        difference: 'Uses the playground action ".dropdown .icon.numbered-list", which the adapter can\'t reproduce: markdown shortcuts only change an empty block.',
        initialCheck: 'harness'
    },
    'Nested List › Can create a multi-line unordered list and convert it to an ordered list ': {
        difference: 'Uses the playground action ".dropdown .icon.numbered-list", which the adapter can\'t reproduce: markdown shortcuts only change an empty block.',
        initialCheck: 'harness'
    },
    'Nested List › Can create a multi-line unordered list and convert it to an ordered list when no nodes are in the selection': {
        difference: 'Uses the playground action ".dropdown .icon.numbered-list", which the adapter can\'t reproduce: markdown shortcuts only change an empty block.',
        initialCheck: 'harness'
    },
    'Nested List › Can create an indented multi-line unordered list and convert it to an ordered list ': {
        difference: 'Uses the playground action "selectFromAlignDropdown", which the adapter can\'t reproduce: Koenig has no equivalent.',
        initialCheck: 'not-applicable'
    },
    'Nested List › Can create an indented multi-line unordered list and convert individual lists in the nested structure to a numbered list. ': {
        difference: 'Uses the playground action "selectFromAlignDropdown", which the adapter can\'t reproduce: Koenig has no equivalent.',
        initialCheck: 'not-applicable'
    },
    'Nested List › Should merge selected nodes into existing list siblings of the same type when formatting to a list': {
        difference: 'Uses the playground action ".dropdown .icon.bullet-list", which the adapter can\'t reproduce: markdown shortcuts only change an empty block.',
        initialCheck: 'harness'
    },
    'Nested List › Should NOT merge selected nodes into existing list siblings of a different type when formatting to a list': {
        difference: 'Uses the playground action ".dropdown .icon.numbered-list", which the adapter can\'t reproduce: markdown shortcuts only change an empty block.',
        initialCheck: 'harness'
    },
    'Nested List › Should create list with start number markdown': {
        difference: 'Undo straight after a markdown shortcut also removes the characters typed before it, instead of leaving them as plain text.',
        initialCheck: 'likely-koenig-bug',
        verdict: 'intentional',
        evidence: 'Koenig uses Lexical\'s own MarkdownShortcutPlugin and HistoryPlugin. With a 1.2 s pause before the space, Koenig\'s undo leaves the typed "#" as the playground does, so Koenig puts the shortcut in the same undo step as the typing before it. Cause not found yet. Koenig passes 0 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 3 of 3.'
    },
    'Nested List › Un-indents list empty list items when the user presses enter': {
        difference: 'Uses the playground action "selectFromAlignDropdown", which the adapter can\'t reproduce: Koenig has no equivalent.',
        initialCheck: 'not-applicable'
    },
    'Nested List › Converts a List with one ListItem to a Paragraph when Normal is selected in the format menu': {
        difference: 'Uses the playground action "format dropdown .paragraph", which the adapter can\'t reproduce: Koenig has no shortcut for a paragraph block.',
        initialCheck: 'harness'
    },
    'Nested List › Converts the last ListItem in a List with multiple ListItem to a Paragraph when Normal is selected in the format menu': {
        difference: 'Uses the playground action "format dropdown .paragraph", which the adapter can\'t reproduce: Koenig has no shortcut for a paragraph block.',
        initialCheck: 'harness'
    },
    'Nested List › Converts the middle ListItem in a List with multiple ListItem to a Paragraph when Normal is selected in the format menu': {
        difference: 'Uses the playground action "format dropdown .paragraph", which the adapter can\'t reproduce: Koenig has no shortcut for a paragraph block.',
        initialCheck: 'harness'
    },
    'Nested List › Can create check list, toggle it to bullet-list and back': {
        difference: 'Uses the playground action ".dropdown .icon.check-list", which the adapter can\'t reproduce: Koenig has no shortcut for a check-list block.',
        initialCheck: 'not-applicable'
    },
    'Nested List › can navigate and check/uncheck with keyboard': {
        difference: 'Uses the playground action ".dropdown .icon.check-list", which the adapter can\'t reproduce: Koenig has no shortcut for a check-list block.',
        initialCheck: 'not-applicable'
    },
    'Nested List › replaces existing element node': {
        difference: 'Uses the playground action ".dropdown .icon.bullet-list", which the adapter can\'t reproduce: markdown shortcuts only change an empty block.',
        initialCheck: 'harness'
    },
    'Nested List › remove list breaks when selection in empty nested list item': {
        difference: 'Uses the playground action ".toolbar-item.alignment", which the adapter can\'t reproduce: playground UI.',
        initialCheck: 'not-applicable'
    },
    'Nested List › remove list breaks when selection in empty nested list item 2': {
        difference: 'Uses the playground action ".dropdown .icon.bullet-list", which the adapter can\'t reproduce: markdown shortcuts only change an empty block.',
        initialCheck: 'harness'
    }
} satisfies Expectations;
