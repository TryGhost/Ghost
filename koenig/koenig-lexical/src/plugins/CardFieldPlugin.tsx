import React from 'react';
import {$createMissingCardFields, $getCardFieldOf, $getCardFieldValue, $getSelectedCardField, $restrictCardFieldBlocks, CardFieldBlocksNode, getCardFieldDefinitions, isCardFieldElement} from '../utils/card-fields';
import {
    $createNodeSelection,
    $getNearestNodeFromDOMNode,
    $getNodeByKey,
    $getSelection,
    $isDecoratorNode,
    $isElementNode,
    $isRangeSelection,
    $setSelection,
    BLUR_COMMAND,
    COMMAND_PRIORITY_CRITICAL,
    COMMAND_PRIORITY_HIGH,
    FOCUS_COMMAND,
    INSERT_PARAGRAPH_COMMAND,
    KEY_ENTER_COMMAND,
    SELECTION_CHANGE_COMMAND,
    SELECTION_INSERT_CLIPBOARD_NODES_COMMAND
} from 'lexical';
import {$isKoenigCard} from '@tryghost/kg-default-nodes';
import {$isListNode} from '@lexical/list';
import {$selectDecoratorNode} from '../utils/$selectDecoratorNode';
import {getRegisteredNodeClasses} from '../utils/lexical-internals';
import {mergeRegister} from '@lexical/utils';
import {useKoenigSelectedCardContext} from '../context/KoenigSelectedCardContext';
import {useLexicalComposerContext} from '@lexical/react/LexicalComposerContext';
import type {CardFieldBehaviour} from '../utils/card-fields';
import type {Klass, LexicalEditor, LexicalNode} from 'lexical';
import type {KoenigCard} from '@tryghost/kg-default-nodes';

// Every card with fields gets them as soon as it is in the document, however
// it was created; see $createMissingCardFields.
function registerCardFieldCreation(editor: LexicalEditor): () => void {
    const cardClasses = [...getRegisteredNodeClasses(editor)]
        .map(([, {klass}]) => klass as Klass<LexicalNode>)
        .filter(klass => Object.keys(getCardFieldDefinitions(klass)).length > 0);

    return mergeRegister(
        ...cardClasses.map(klass => editor.registerNodeTransform(klass, (card) => {
            if ($isKoenigCard(card)) {
                $createMissingCardFields(card);
            }
        })),
        editor.registerNodeTransform(CardFieldBlocksNode, $restrictCardFieldBlocks)
    );
}

// Each behaviour that a field of a registered card declares, registered once
// on this editor for the nodes of the fields that declare it; see
// CardFieldBehaviour.
export function registerCardFieldBehaviours(editor: LexicalEditor): () => void {
    const behaviours = new Set<CardFieldBehaviour>();
    for (const [, {klass}] of getRegisteredNodeClasses(editor)) {
        for (const definition of Object.values(getCardFieldDefinitions(klass))) {
            definition.behaviours?.forEach(behaviour => behaviours.add(behaviour));
        }
    }

    return mergeRegister(...[...behaviours].map((behaviour) => {
        return behaviour(editor, node => $getCardFieldOf(node)?.definition.behaviours?.includes(behaviour) ?? false);
    }));
}

// What Enter does in a field, from the field's definition. Shift+Enter and
// Ctrl/Cmd+Enter are KoenigBehaviourPlugin's, as is leaving the card.
function registerCardFieldEnter(editor: LexicalEditor): () => void {
    return editor.registerCommand(KEY_ENTER_COMMAND, (event) => {
        const field = $getSelectedCardField();
        if (!event || event.shiftKey || event.metaKey || event.ctrlKey || field === null) {
            return false;
        }
        const {enter} = field.definition;
        if (enter === 'leaveCard') {
            return false;
        }
        event.preventDefault();
        if (enter === undefined) {
            // a field of one paragraph has nowhere to put another
            if (field.definition.singleParagraph) {
                return true;
            }
            // a new paragraph in the field, which Koenig would otherwise take
            // for Enter on a selected card
            return editor.dispatchCommand(INSERT_PARAGRAPH_COMMAND, undefined);
        }
        $getCardFieldValue(field.card, enter.focusField)?.selectEnd();
        return true;
    }, COMMAND_PRIORITY_HIGH);
}

// What a single-paragraph field takes of pasted content: the text of the first
// block, without cards. Of several pasted blocks a nested editor keeps the
// first (RestrictContentPlugin). Lexical alone would run the text of every
// block together.
function $firstParagraphOf(nodes: LexicalNode[]): LexicalNode[] {
    const isBlock = (node: LexicalNode) => ($isElementNode(node) || $isDecoratorNode(node)) && !node.isInline();
    const content = nodes.filter(node => !$isDecoratorNode(node) || node.isInline());
    const first = content[0];
    if (first === undefined) {
        return [];
    }
    if (!isBlock(first)) {
        const firstBlock = content.findIndex(isBlock);
        return firstBlock === -1 ? content : content.slice(0, firstBlock);
    }
    const block = $isListNode(first) ? first.getFirstChild() : first;
    return $isElementNode(block) ? block.getChildren() : [];
}

function registerCardFieldPaste(editor: LexicalEditor): () => void {
    return editor.registerCommand(SELECTION_INSERT_CLIPBOARD_NODES_COMMAND, ({nodes, selection}) => {
        const field = $isRangeSelection(selection) ? $getSelectedCardField(selection) : null;
        if (!$isRangeSelection(selection) || field === null) {
            return false;
        }
        // a longer field takes every block but cards; $restrictCardFieldBlocks
        // then makes paragraphs of the blocks it doesn't allow
        selection.insertNodes(field.definition.singleParagraph ? $firstParagraphOf(nodes) : nodes.filter(node => !$isDecoratorNode(node) || node.isInline()));
        return true;
    }, COMMAND_PRIORITY_HIGH);
}

// WORKAROUND (Lexical 0.54, facebook/lexical#10070): keeps the editor's focus
// state right while the caret is in a card field.
//
// A field is an editing host of its own inside the card's non-editable DOM.
// Lexical listens for `focus` and `blur` on the root element only, and neither
// event bubbles, so the caret moving from the body into a field looks to
// Lexical like the editor losing focus. Koenig's blur handling would run, and
// under collaboration the other clients would stop drawing this user's caret.
function registerCardFieldFocus(editor: LexicalEditor): () => void {
    const isInside = (target: EventTarget | null) => {
        const root = editor.getRootElement();
        return root !== null && target instanceof Node && root.contains(target);
    };
    const isField = (target: EventTarget | null) => {
        return target instanceof HTMLElement && target.hasAttribute('data-lexical-slot') && isInside(target);
    };
    // focus crossing between a field and the world outside the editor
    const onFocusIn = (event: FocusEvent) => {
        if (isField(event.target) && !isInside(event.relatedTarget)) {
            editor.dispatchCommand(FOCUS_COMMAND, event);
        }
    };
    const onFocusOut = (event: FocusEvent) => {
        if (isField(event.target) && !isInside(event.relatedTarget)) {
            editor.dispatchCommand(BLUR_COMMAND, event);
        }
    };


    // WORKAROUND (Lexical 0.54): gives the focus to a field's container when
    // Lexical gives it to the root element while the caret is in the field.
    //
    // When an update finds the browser's focus outside the editor, as it is
    // after a focused control of a card has gone away, Lexical focuses the
    // root element so the caret shows (`updateDOMSelection` in
    // lexical/src/LexicalSelection.ts), and `editor.focus()` does the same.
    // The caret in a field belongs to the field's container, a different
    // editing host, so the browser moves it to the start of the document and
    // the card is deselected. A focus that code gives has no element it came
    // from and no mouse button down.
    let isPointerDown = false;
    const onPointerDown = () => {
        isPointerDown = true;
    };
    const onPointerUp = () => {
        isPointerDown = false;
    };
    const onRootFocus = (event: FocusEvent) => {
        if (event.target !== editor.getRootElement() || event.relatedTarget !== null || isPointerDown) {
            return;
        }
        const container = editor.getEditorState().read(() => {
            const field = $getSelectedCardField();
            const element = field === null ? null : editor.getElementByKey(field.value.getKey());
            return element?.closest<HTMLElement>('[data-lexical-slot]') ?? null;
        });
        if (container === null || container.contentEditable !== 'true') {
            return;
        }
        container.focus({preventScroll: true});
        // the browser puts the caret at the start of an element that is given
        // the focus, so the editor's selection is written to the page again
        editor.update(() => {
            const selection = $getSelection();
            if (selection !== null) {
                $setSelection(selection.clone());
            }
        }, {tag: 'history-merge'});
    };

    return mergeRegister(
        editor.registerRootListener((root, previousRoot) => {
            previousRoot?.removeEventListener('focusin', onFocusIn);
            previousRoot?.removeEventListener('focusout', onFocusOut);
            previousRoot?.removeEventListener('focus', onRootFocus);
            previousRoot?.ownerDocument.removeEventListener('pointerdown', onPointerDown, true);
            previousRoot?.ownerDocument.removeEventListener('pointerup', onPointerUp, true);
            root?.addEventListener('focusin', onFocusIn);
            root?.addEventListener('focusout', onFocusOut);
            root?.addEventListener('focus', onRootFocus);
            root?.ownerDocument.addEventListener('pointerdown', onPointerDown, true);
            root?.ownerDocument.addEventListener('pointerup', onPointerUp, true);
        }),
        // focus moving from the body into a field: the editor is still focused
        editor.registerCommand(BLUR_COMMAND, event => event.target === editor.getRootElement() && isField(event.relatedTarget), COMMAND_PRIORITY_CRITICAL)
    );
}

// A browser selection of everything in a field's container, as a drag from the
// container's edge or `selectNodeContents` makes, starts and ends on the
// container and not in a node of the document. Lexical can't read it: it
// keeps the selection it had, or has none and Koenig deselects the card. The
// selection meant is the field's content, or one end of it.
function $selectContentOfSelectedContainer(editor: LexicalEditor): void {
    const domSelection = window.getSelection();
    const container = domSelection?.anchorNode;
    if (!domSelection || !(container instanceof HTMLElement) || container !== domSelection.focusNode || !isCardFieldElement(editor, container)) {
        return;
    }
    const name = container.getAttribute('data-lexical-slot') ?? '';
    const card = $getNearestNodeFromDOMNode(container);
    const value = card === null ? null : $getCardFieldValue(card, name);
    // nothing to do when Lexical did read it as a selection in this field
    const selected = $getSelectedCardField();
    if (value === null || (selected !== null && selected.value.is(value))) {
        return;
    }
    if (!domSelection.isCollapsed) {
        value.select(0, value.getChildrenSize());
    } else if (domSelection.anchorOffset === 0) {
        value.selectStart();
    } else {
        value.selectEnd();
    }
}

// Runs the card fields the main editor keeps in slots: creates them, keeps the caret out
// of the fields of a card that isn't being edited, keeps pasted blocks out of
// them, and keeps Lexical's focus state right while the caret is in one.
export const CardFieldPlugin = () => {
    const [editor] = useLexicalComposerContext();
    const {selectedCardKey, isEditingCard} = useKoenigSelectedCardContext();

    // The card being edited is React state, and a card's edit mode is nobody
    // else's business under collaboration, so it is not in the document. The
    // handlers below read it when they run.
    const editingCardKeyRef = React.useRef<string | null>(null);
    React.useLayoutEffect(() => {
        editingCardKeyRef.current = isEditingCard ? selectedCardKey : null;
    }, [selectedCardKey, isEditingCard]);

    React.useEffect(() => {
        // The card to select in place of a caret that is in one of its fields
        // while the card isn't being edited.
        //
        // WORKAROUND (Lexical 0.54): a field follows the editor's editable
        // state and can't be made read-only by itself, and Lexical writes
        // `contenteditable` back on every reconcile of the card, so the field
        // is closed by refusing the selection.
        const $cardHoldingStrayCaret = (): KoenigCard | null => {
            const selection = $getSelection();
            if (!$isRangeSelection(selection)) {
                return null;
            }
            const field = $getSelectedCardField(selection);
            // a caption is open whenever its card shows it
            if (field === null || field.definition.caption) {
                return null;
            }
            return field.card.getKey() !== editingCardKeyRef.current ? field.card : null;
        };

        // The card being edited, when the browser's selection has just left
        // one of its fields for somewhere Lexical can't put a caret: one of
        // the card's own controls, such as the place a colour picker's input
        // was before the picker closed. The caret was what kept the card
        // selected, and without a selection Koenig deselects the card and
        // removes it if it is empty. A nested editor with `hasSettingsPanel`
        // selects its card when it loses the focus, for the same reason.
        const $cardThatLostCaret = (): KoenigCard | null => {
            if ($getSelection() !== null || editingCardKeyRef.current === null) {
                return null;
            }
            const previousCardKey = editor.getEditorState().read(() => $getSelectedCardField()?.card.getKey());
            const card = previousCardKey === editingCardKeyRef.current ? $getNodeByKey(previousCardKey) : null;
            if (!$isKoenigCard(card)) {
                return null;
            }
            // only when the browser's selection is still somewhere in the card
            const cardElement = editor.getElementByKey(card.getKey());
            return cardElement?.contains(window.getSelection()?.anchorNode ?? null) ? card : null;
        };

        return mergeRegister(
            registerCardFieldCreation(editor),
            registerCardFieldBehaviours(editor),
            registerCardFieldFocus(editor),
            registerCardFieldEnter(editor),
            registerCardFieldPaste(editor),
            // a caret that comes from the browser: this runs inside the update
            // that read it, so a caret in a closed field is never committed
            editor.registerCommand(SELECTION_CHANGE_COMMAND, () => {
                $selectContentOfSelectedContainer(editor);
                const card = $cardHoldingStrayCaret();
                if (card !== null) {
                    $selectDecoratorNode(card);
                }
                const cardThatLostCaret = $cardThatLostCaret();
                if (cardThatLostCaret !== null) {
                    const selection = $createNodeSelection();
                    selection.add(cardThatLostCaret.getKey());
                    $setSelection(selection);
                }
                return false;
            }, COMMAND_PRIORITY_CRITICAL),
            // a caret set by code: undo, another plugin, another collaborator's change
            editor.registerUpdateListener(({editorState}) => {
                if (editorState.read(() => $cardHoldingStrayCaret() !== null)) {
                    editor.update(() => {
                        const card = $cardHoldingStrayCaret();
                        if (card !== null) {
                            $selectDecoratorNode(card);
                        }
                    }, {tag: 'history-merge'});
                }
            })
        );
    }, [editor]);

    return null;
};

export default CardFieldPlugin;
