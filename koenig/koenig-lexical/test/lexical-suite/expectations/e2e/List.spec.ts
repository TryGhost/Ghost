import type {Expectations} from '../../adapter/expectations.ts';

export default {
    'Nested List › Can indent a list with a list item in between nested lists': {
        difference: 'Uses the playground action "selectFromAlignDropdown", which the adapter can\'t reproduce: Koenig has no equivalent.',
        initialCheck: 'not-applicable'
    },
    'Nested List › Can create a list and then toggle it back to original state.': {
        difference: 'Uses the playground action "selectFromAlignDropdown", which the adapter can\'t reproduce: Koenig has no equivalent.',
        initialCheck: 'not-applicable',
        evidence: 'Koenig passes every step before the test indents with clickIndentButton, including turning the list back into paragraphs.'
    },
    'Nested List › Can create an unordered list and convert it to an ordered list ': {
        difference: 'Uses the playground action ".block-controls", which the adapter can\'t reproduce: playground UI.',
        initialCheck: 'harness'
    },
    'Nested List › Can create a multi-line unordered list and convert it to an ordered list ': {
        difference: 'Switching a bulleted list of several items to a numbered list leaves most items in the bulleted list.',
        initialCheck: 'harness',
        evidence: 'Koenig has no shortcut that changes a list\'s type, so the adapter does what a Koenig user does: Ctrl+L to remove the list, then Ctrl+Alt+L. Both shortcuts act on the selected list items only, and the test leaves the caret in the last item, so only that item becomes a numbered list. The playground\'s block-type menu changes the whole list. Koenig passes 0 of 5 runs.'
    },
    'Nested List › Can create a multi-line unordered list and convert it to an ordered list when no nodes are in the selection': {
        difference: 'Switching a bulleted list of several items to a numbered list leaves most items in the bulleted list.',
        initialCheck: 'harness',
        evidence: 'Koenig has no shortcut that changes a list\'s type, so the adapter does what a Koenig user does: Ctrl+L to remove the list, then Ctrl+Alt+L. Both shortcuts act on the selected list items only, and the test leaves the caret in the last item, so only that item becomes a numbered list. The playground\'s block-type menu changes the whole list. Koenig passes 0 of 5 runs.'
    },
    'Nested List › Can create an indented multi-line unordered list and convert it to an ordered list ': {
        difference: 'Uses the playground action "selectFromAlignDropdown", which the adapter can\'t reproduce: Koenig has no equivalent.',
        initialCheck: 'not-applicable'
    },
    'Nested List › Can create an indented multi-line unordered list and convert individual lists in the nested structure to a numbered list. ': {
        difference: 'Uses the playground action "selectFromAlignDropdown", which the adapter can\'t reproduce: Koenig has no equivalent.',
        initialCheck: 'not-applicable'
    },
    'Nested List › Can create check list, toggle it to bullet-list and back': {
        difference: 'Uses the playground action ".dropdown .icon.check-list", which the adapter can\'t reproduce: Koenig has no shortcut for a check-list block.',
        initialCheck: 'not-applicable'
    },
    'Nested List › can navigate and check/uncheck with keyboard': {
        difference: 'Uses the playground action ".dropdown .icon.check-list", which the adapter can\'t reproduce: Koenig has no shortcut for a check-list block.',
        initialCheck: 'not-applicable'
    },
    'Nested List › remove list breaks when selection in empty nested list item': {
        difference: 'Uses the playground action ".toolbar-item.alignment", which the adapter can\'t reproduce: playground UI.',
        initialCheck: 'not-applicable'
    },
    'Nested List › remove list breaks when selection in empty nested list item 2': {
        difference: 'Uses the playground action ".toolbar-item.alignment", which the adapter can\'t reproduce: playground UI.',
        initialCheck: 'not-applicable'
    },
    'Nested List › Should retain selection style when exiting list': {
        difference: 'Uses the playground action "selectFromColorPicker", which the adapter can\'t reproduce: Koenig has no equivalent.',
        initialCheck: 'not-applicable'
    },
    'Nested List › Can toggle format for multi-line list of each type without losing indentation state.': {
        difference: 'Uses the playground action "selectFromAlignDropdown", which the adapter can\'t reproduce: Koenig has no equivalent.',
        initialCheck: 'not-applicable'
    },
    'Nested List › new list item should preserve format from previous list item even after new list item is indented': {
        difference: 'The new list item isn\'t indented, though it keeps the bold format the test checks.',
        initialCheck: 'harness',
        evidence: 'The test indents with the playground\'s Cmd+] shortcut from keyboardShortcuts/index.mjs, which sync.ts copies unchanged; Koenig indents list items with Tab. New in Lexical 0.25.0. Koenig passes 0 of 3 runs; Lexical\'s own 0.25.0 playground in Chrome 158 passes 3 of 3. Alone: Koenig passes 0 of 10.'
    },
    'Nested List › collapseAtStart for bullet list with text inside autolink': {
        difference: 'The typed URL stays plain text instead of becoming a link.',
        initialCheck: 'likely-intentional',
        evidence: 'Koenig doesn\'t register Lexical\'s AutoLinkPlugin. Backspace at the start of a list item that starts with a link turns it into a paragraph in Koenig too (backspace-behaviour acceptance test). New in Lexical 0.25.0. Koenig passes 0 of 3 runs; Lexical\'s own 0.25.0 playground in Chrome 158 passes 3 of 3. Alone: Koenig passes 0 of 10.'
    },
    'Nested List › Can create a list and partially copy some content out of it': {
        difference: 'Copies 11 characters from the start of the second line of the list item instead of from the start of the item.',
        initialCheck: 'harness',
        evidence: 'Outside macOS, moveToEditorBeginning in keyboardShortcuts/index.mjs presses PageUp. Chrome moves the caret up by about one height of the editable element, and Koenig\'s editor is only as tall as its text, so from the last of 10 lines the caret lands on the second line. On macOS the helper presses Cmd+ArrowUp, which goes to the start, and Koenig passes. In the Linux Playwright image Koenig passes 0 of 5 runs; on macOS it passes.',
        platforms: ['linux', 'win32']
    },
    'Nested List › Should outdent if indented when the backspace key is pressed only at the front': {
        difference: 'Uses the playground action "insertDateTime", which the adapter can\'t reproduce: Koenig has no equivalent.',
        initialCheck: 'not-applicable'
    },
    'Nested List › Can indent/outdent multiple list nodes in a list with multiple levels of indentation': {
        difference: 'Uses the playground action "selectFromAlignDropdown", which the adapter can\'t reproduce: Koenig has no equivalent.',
        initialCheck: 'not-applicable'
    },
    'Checklist focus option › (shouldDisableFocusOnClickChecklist: true) Keeps focus outside the editor when clicking a checklist item': {
        difference: 'Uses the playground action ".dropdown .icon.check-list", which the adapter can\'t reproduce: Koenig has no check lists.',
        initialCheck: 'not-applicable'
    },
    'Checklist focus option › (shouldDisableFocusOnClickChecklist: false) Moves focus into the editor/listItem when clicking a checklist item': {
        difference: 'Uses the playground action ".dropdown .icon.check-list", which the adapter can\'t reproduce: Koenig has no check lists.',
        initialCheck: 'not-applicable'
    },
    'Checklist space key › typing a space in the label leaves the checkbox alone': {
        difference: 'Uses the playground action ".dropdown .icon.check-list", which the adapter can\'t reproduce: Koenig has no shortcut for a check-list block.',
        initialCheck: 'not-applicable'
    },
    'Checklist space key › space toggles the item after its checkbox is clicked': {
        difference: 'Uses the playground action ".dropdown .icon.check-list", which the adapter can\'t reproduce: Koenig has no shortcut for a check-list block.',
        initialCheck: 'not-applicable'
    },
    'Checklist space key › clicking the label after the checkbox gives focus back': {
        difference: 'Uses the playground action ".dropdown .icon.check-list", which the adapter can\'t reproduce: Koenig has no shortcut for a check-list block.',
        initialCheck: 'not-applicable'
    },
    'Checklist space key › space toggles the item the arrow key moved onto': {
        difference: 'Uses the playground action ".dropdown .icon.check-list", which the adapter can\'t reproduce: Koenig has no shortcut for a check-list block.',
        initialCheck: 'not-applicable'
    },
    'Checklist space key › space toggles the item the left arrow moved onto': {
        difference: 'Uses the playground action ".dropdown .icon.check-list", which the adapter can\'t reproduce: Koenig has no shortcut for a check-list block.',
        initialCheck: 'not-applicable'
    },
    'Checklist space key › the item does not hold the focus for the length of the press': {
        difference: 'Uses the playground action ".dropdown .icon.check-list", which the adapter can\'t reproduce: Koenig has no shortcut for a check-list block.',
        initialCheck: 'not-applicable'
    },
    'Checklist space key › an arrow key that moves the caret hands focus back to the editor': {
        difference: 'Uses the playground action ".dropdown .icon.check-list", which the adapter can\'t reproduce: Koenig has no shortcut for a check-list block.',
        initialCheck: 'not-applicable'
    },
    'Checklist space key › the left arrow leaves the item when the checkbox already holds focus': {
        difference: 'Uses the playground action ".dropdown .icon.check-list", which the adapter can\'t reproduce: Koenig has no shortcut for a check-list block.',
        initialCheck: 'not-applicable'
    },
    'Checklist space key › the right arrow moves the caret off a checkbox the left arrow reached': {
        difference: 'Uses the playground action ".dropdown .icon.check-list", which the adapter can\'t reproduce: Koenig has no shortcut for a check-list block.',
        initialCheck: 'not-applicable'
    },
    'Checklist space key › typing in the label hands focus back to the editor': {
        difference: 'Uses the playground action ".dropdown .icon.check-list", which the adapter can\'t reproduce: Koenig has no shortcut for a check-list block.',
        initialCheck: 'not-applicable'
    },
    'Checklist space key › space after a checkbox click types at a caret in another block': {
        difference: 'Uses the playground action ".dropdown .icon.check-list", which the adapter can\'t reproduce: Koenig has no shortcut for a check-list block.',
        initialCheck: 'not-applicable'
    }
} satisfies Expectations;
