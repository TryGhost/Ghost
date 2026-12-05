import type {Expectations} from '../../adapter/expectations.ts';

export default {
    'Nested List › Can create a list and partially copy some content out of it': {
        difference: 'Fails when the test presses keys faster than Chrome reports each caret move to Lexical.',
        initialCheck: 'harness',
        evidence: 'Koenig passes 1 of 5 runs; Lexical\'s own 0.13.1 playground in Chrome 158 passes 0 of 3, failing the same two ways: the caret moves before Enter are ignored, or the copied text is empty. At 0.17.1: Koenig passes 0 of 3 runs; Lexical\'s own 0.17.1 playground in Chrome 158 passes 0 of 3. At 0.22.0: Koenig passes 0 of 3 runs; Lexical\'s own 0.22.0 playground in Chrome 158 passes 0 of 3. At 0.25.0: Koenig passes 0 of 3 runs; Lexical\'s own 0.25.0 playground in Chrome 158 passes 0 of 3. At 0.29.0: Koenig passes 0 of 3 runs; Lexical\'s own 0.29.0 playground in Chrome 158 passes 0 of 3. At 0.38.2: Lexical\'s playground passes it, so it is no longer a Lexical failure. Koenig passes 2 of 2 runs when Playwright waits 25 ms between actions (PLAYWRIGHT_SLOWMO=25), so a key press arrives before Lexical has read the caret move before it, as for "Can delete block elements" at 0.25.0. A person\'s next key comes after Chrome reports the move. Koenig passes 0 of 3 runs; Lexical\'s own 0.38.2 playground in Chrome 158 passes 3 of 3.',
        flaky: true
    },
    'Nested List › Should outdent if indented when the backspace key is pressed': {
        difference: 'Uses the playground action "selectFromAlignDropdown", which the adapter can\'t reproduce: Koenig has no equivalent.',
        initialCheck: 'not-applicable'
    },
    'Nested List › Can indent a list with a list item in between nested lists': {
        difference: 'Uses the playground action "selectFromAlignDropdown", which the adapter can\'t reproduce: Koenig has no equivalent.',
        initialCheck: 'not-applicable'
    },
    'Nested List › Can create a list and then toggle it back to original state.': {
        difference: 'Turning a list of several items back into paragraphs with Ctrl+L merges every item into one paragraph, instead of making a paragraph of each item.',
        initialCheck: 'likely-koenig-bug',
        evidence: 'KoenigBehaviourPlugin\'s Ctrl+L handler passes "() => pNode" to $setBlocksType, so every selected list item is replaced by the same paragraph node. Koenig\'s own format-shortcuts test only removes a one-item list. Koenig passes 0 of 5 runs.'
    },
    'Nested List › Can create an unordered list and convert it to an ordered list ': {
        difference: 'Uses the playground action ".block-controls", which the adapter can\'t reproduce: playground UI.',
        initialCheck: 'harness'
    },
    'Nested List › Can create a multi-line unordered list and convert it to an ordered list ': {
        difference: 'Switching a bulleted list of several items to a numbered list leaves most items in the bulleted list.',
        initialCheck: 'likely-koenig-bug',
        evidence: 'Koenig has no shortcut that changes a list\'s type, so the adapter does what a Koenig user does: Ctrl+L to remove the list, then Ctrl+Alt+L. KoenigBehaviourPlugin\'s Ctrl+L handler passes "() => pNode" to $setBlocksType, so every selected list item is replaced by the same paragraph node. Koenig\'s own format-shortcuts test only removes a one-item list. Koenig passes 0 of 5 runs.'
    },
    'Nested List › Can create a multi-line unordered list and convert it to an ordered list when no nodes are in the selection': {
        difference: 'Switching a bulleted list of several items to a numbered list leaves most items in the bulleted list.',
        initialCheck: 'likely-koenig-bug',
        evidence: 'Koenig has no shortcut that changes a list\'s type, so the adapter does what a Koenig user does: Ctrl+L to remove the list, then Ctrl+Alt+L. KoenigBehaviourPlugin\'s Ctrl+L handler passes "() => pNode" to $setBlocksType, so every selected list item is replaced by the same paragraph node. Koenig\'s own format-shortcuts test only removes a one-item list. Koenig passes 0 of 5 runs.'
    },
    'Nested List › Can create an indented multi-line unordered list and convert it to an ordered list ': {
        difference: 'Uses the playground action "selectFromAlignDropdown", which the adapter can\'t reproduce: Koenig has no equivalent.',
        initialCheck: 'not-applicable'
    },
    'Nested List › Can create an indented multi-line unordered list and convert individual lists in the nested structure to a numbered list. ': {
        difference: 'Uses the playground action "selectFromAlignDropdown", which the adapter can\'t reproduce: Koenig has no equivalent.',
        initialCheck: 'not-applicable'
    },
    'Nested List › Un-indents list empty list items when the user presses enter': {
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
    'Nested List › Can create a list containing inline blocks and then toggle it back to original state.': {
        difference: 'In some full suite runs the floating toolbar never appears for the text selected with Shift+ArrowLeft, so the link can\'t be made.',
        initialCheck: 'likely-koenig-bug',
        evidence: 'The toolbar shows once Lexical has read a range selection, so Lexical never read this one, the same stale-selection symptom as the lexical-bug tests. Koenig passes 3 of 3 runs with --repeat-each and 5 of 5 alone, but failed 2 of 5 full runs at 0.22.0 (1 in 7 and then 2 of 3 at 0.17.1); Lexical\'s own 0.22.0 playground in Chrome 158 passes 3 of 3. At 0.25.0: Koenig passes 3 of 3 runs; Lexical\'s own 0.25.0 playground in Chrome 158 passes 3 of 3. Alone: Koenig passes 10 of 10. At 0.29.0: Koenig passes 3 of 3 runs; Lexical\'s own 0.29.0 playground in Chrome 158 passes 3 of 3. Alone: Koenig passes 10 of 10. At 0.38.2: Koenig passes 3 of 3 runs; Lexical\'s own 0.38.2 playground in Chrome 158 passes 3 of 3. Alone: Koenig passes 10 of 10.',
        flaky: true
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
    'Nested List › Should outdent if indented when the backspace key is pressed only at the front': {
        difference: 'Uses the playground action "insertDateTime", which the adapter can\'t reproduce: Koenig has no equivalent.',
        initialCheck: 'not-applicable'
    },
    'Nested List › Can indent/outdent multiple list nodes in a list with multiple levels of indentation': {
        difference: 'Uses the playground action "selectFromAlignDropdown", which the adapter can\'t reproduce: Koenig has no equivalent.',
        initialCheck: 'not-applicable'
    },
    'Nested List › Can create multiple bullet lists and then toggle off the list.': {
        difference: 'Turning a list of several items back into paragraphs with Ctrl+L merges every item into one paragraph, instead of making a paragraph of each item.',
        initialCheck: 'likely-koenig-bug',
        evidence: 'KoenigBehaviourPlugin\'s Ctrl+L handler passes "() => pNode" to $setBlocksType, so every selected list item is replaced by the same paragraph node. Koenig\'s own format-shortcuts test only removes a one-item list. Koenig passes 0 of 5 runs. Renamed from "Can create mutliple bullet lists and then toggle off the list." in 0.38.2. Koenig passes 0 of 3 runs; Lexical\'s own 0.38.2 playground in Chrome 158 passes 3 of 3.'
    }
} satisfies Expectations;
