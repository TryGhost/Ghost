import CardContext from '../context/CardContext';
import React from 'react';
import {
    $createNodeSelection,
    $getRoot,
    $getSelection,
    $isElementNode,
    $isParagraphNode,
    $isRangeSelection,
    $isTextNode,
    $setSelection,
    BLUR_COMMAND,
    COMMAND_PRIORITY_LOW,
    DELETE_CHARACTER_COMMAND,
    DELETE_LINE_COMMAND,
    DELETE_WORD_COMMAND,
    FOCUS_COMMAND,
    KEY_ENTER_COMMAND
} from 'lexical';
import {getParentEditor} from '../utils/lexical-internals';
import {mergeRegister} from '@lexical/utils';
import {useIsDocumentEditable} from '../hooks/useIsDocumentEditable';
import {useLexicalComposerContext} from '@lexical/react/LexicalComposerContext.js';
import type {LexicalNode, PointType} from 'lexical';

// Whether a point is at the very start (or end) of the editor's content: at
// offset 0 (or the node's end) of a node on the chain of first (or last)
// children down from the root
function $isAtEdgeOfEditor(point: PointType, atStart: boolean): boolean {
    const node = point.getNode();
    const size = $isTextNode(node) ? node.getTextContentSize() : $isElementNode(node) ? node.getChildrenSize() : 0;
    if (point.offset !== (atStart ? 0 : size)) {
        return false;
    }
    let edgeNode: LexicalNode | null = $getRoot();
    while (edgeNode) {
        if (edgeNode.is(node)) {
            return true;
        }
        edgeNode = $isElementNode(edgeNode) ? (atStart ? edgeNode.getFirstChild() : edgeNode.getLastChild()) : null;
    }
    return false;
}

function KoenigNestedEditorPlugin({
    autoFocus,
    focusNext,
    hasSettingsPanel,
    // Enter will focus the next card if this is true
    defaultKoenigEnterBehaviour = false
}) {
    const [editor] = useLexicalComposerContext();
    const {isEditing: isParentCardEditing, nodeKey: parentCardNodeKey} = React.useContext(CardContext);

    // using state here because this component can get re-rendered after the
    // editor's editable state changes so we need to re-focus on re-render
    const [shouldFocus, setShouldFocus] = React.useState(autoFocus);

    // The editor is editable while the document is and, inside a card, while
    // the card is being edited. Set it before the browser paints, or a card
    // editor mounting after undo is briefly contenteditable and the browser's
    // selectionchange events disturb the main editor's selection.
    const isDocumentEditable = useIsDocumentEditable();
    React.useLayoutEffect(() => {
        const isCardEditing = parentCardNodeKey === undefined || !!isParentCardEditing;
        editor.setEditable(isDocumentEditable && isCardEditing);
    }, [editor, isDocumentEditable, isParentCardEditing, parentCardNodeKey]);

    React.useEffect(() => {
        // prevent nested editor getting focus when its card isn't being edited
        if (!isParentCardEditing) {
            return;
        }

        if (shouldFocus) {
            editor.focus(() => {
                editor.getRootElement().focus({preventScroll: true});
            });
        }
    }, [shouldFocus, editor, isParentCardEditing]);

    React.useEffect(() => {
        return mergeRegister(
            // watch for editor becoming editable rather than relying on an `isEditing` prop
            // because the prop will change before the contenteditable becomes editable, meaning
            // we try to focus a non-editable editor which puts focus on the main editor instead
            editor.registerEditableListener((isEditable) => {
                if (!autoFocus) {
                    return;
                }

                if (isEditable) {
                    setShouldFocus(true);
                } else {
                    setShouldFocus(false);
                }
            }),
            editor.registerCommand(
                KEY_ENTER_COMMAND,
                (event) => {
                    // Lexical dispatches Enter without an event when an IME composition ends in a newline
                    if (!event) {
                        return false;
                    }

                    // let the parent editor handle the edit mode product
                    if (event.metaKey || event.ctrlKey) {
                        event._fromNested = true;
                        getParentEditor(editor)?.dispatchCommand(KEY_ENTER_COMMAND, event);
                        return true;
                    }

                    // move focus to the next editor if it exists (e.g. from header to content editor)
                    if (focusNext && !event.shiftKey) {
                        event.preventDefault();
                        focusNext.focus(() => {
                            focusNext.getRootElement().focus({preventScroll: true});
                        });
                        return true;
                    }

                    if (defaultKoenigEnterBehaviour) {
                        // allow shift+enter to create a line break
                        if (event.shiftKey) {
                            return false;
                        }

                        // otherwise, let the parent editor handle the enter key
                        // - with ctrl/cmd+enter toggles edit mode
                        // - or creates paragraph after card and moves cursor
                        event._fromNested = true;
                        getParentEditor(editor)?.dispatchCommand(KEY_ENTER_COMMAND, event);

                        // prevent normal/KoenigBehaviourPlugin enter key behaviour
                        return true;
                    }
                    return false;
                },
                COMMAND_PRIORITY_LOW
            ),
            // Deleting forwards at the end of a card's text, or backwards at the
            // start of a paragraph that starts it, has nothing to remove; a
            // list item, quote or heading there still turns into a paragraph.
            // Lexical would otherwise measure what to remove by moving the
            // browser's caret, which leaves the card's editor for the main
            // editor's text, or, beside a card at the start or end of the
            // document, for Lexical's zero-size anchor there; the main editor
            // then takes the selection, and typing in the card is lost.
            ...[DELETE_CHARACTER_COMMAND, DELETE_WORD_COMMAND, DELETE_LINE_COMMAND].map(command => editor.registerCommand(
                command,
                (isBackward: boolean) => {
                    const selection = $getSelection();
                    return $isRangeSelection(selection)
                        && selection.isCollapsed()
                        && $isAtEdgeOfEditor(selection.focus, isBackward)
                        && (!isBackward || $isParagraphNode($getRoot().getFirstChild()));
                },
                COMMAND_PRIORITY_LOW
            )),
            // The main editor keeps its selection, often the card itself, until
            // Chrome reports a selection change in this editor, a frame or more
            // after focus moves here. A caret move out of the card before that
            // report leaves the main editor's selection where it was, so the
            // card stays in edit mode. Clearing it now, as Lexical does on that
            // report, lets the main editor take the next caret move as a change.
            editor.registerCommand(
                FOCUS_COMMAND,
                () => {
                    getParentEditor(editor)?.update(() => {
                        $setSelection(null);
                    }, {tag: 'history-merge'});
                    return false;
                },
                COMMAND_PRIORITY_LOW
            ),
            editor.registerCommand(
                BLUR_COMMAND,
                () => {
                    // when the nested editor is selected, the parent editor clears its selection so we need to
                    //   return parent editor selection to the card when the nested editor loses focus
                    const parentEditor = getParentEditor(editor);
                    if (hasSettingsPanel && parentEditor) {
                        parentEditor.getEditorState().read(() => {
                            parentEditor.update(() => {
                                if (!$getSelection()) {
                                    const selection = $createNodeSelection();
                                    selection.add(parentCardNodeKey);
                                    $setSelection(selection);
                                }
                            }, {tag: 'history-merge'}); // don't include an undo history entry for this change of selection
                        });

                        return true;
                    }

                    return false;
                },
                COMMAND_PRIORITY_LOW
            )
        );
    }, [editor, autoFocus, focusNext, parentCardNodeKey, hasSettingsPanel, defaultKoenigEnterBehaviour]);

    return null;
}

export default KoenigNestedEditorPlugin;
