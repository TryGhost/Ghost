import CardContext from '../context/CardContext';
import KoenigComposerContext from '../context/KoenigComposerContext';
import React from 'react';
import {
    $createNodeSelection,
    $getNodeByKey,
    $getSelection,
    $isNodeSelection,
    $setSelection,
    COMMAND_PRIORITY_HIGH,
    KEY_ARROW_DOWN_COMMAND,
    KEY_ARROW_UP_COMMAND,
    KEY_DOWN_COMMAND,
    KEY_ESCAPE_COMMAND,
    isHTMLElement,
    mountSlotContainer,
    unmountSlotContainer
} from 'lexical';
import {$getCardFieldValue, $getSelectedCardField, $isCardFieldEmpty} from '../utils/card-fields';
import {$selectDecoratorNode} from '../utils/$selectDecoratorNode';
import {mergeRegister} from '@lexical/utils';
import {useLexicalComposerContext} from '@lexical/react/LexicalComposerContext';
import type {CardFieldDefinition} from '../utils/card-fields';
import type {LexicalEditor, NodeKey} from 'lexical';

// Shows a card field inside the element the returned ref is put on, as an
// editing host only while `isOpen`.
//
// Lexical renders every field into a hidden container inside the card's own
// DOM element. A card shows a field by moving that container into its React
// output, and has to hand it back before the React element goes away, or the
// field's DOM leaves the document with it.
//
// WORKAROUND (Lexical 0.54, React 18): the mounting is `useLexicalSlotRef`
// from @lexical/react written as an effect. That hook hands the container back
// from a ref callback's cleanup function, which only React 19 calls.
//
// WORKAROUND (Lexical 0.54): Lexical makes every field's container editable
// whenever the editor is, and writes that back each time it reconciles the
// card, so a closed field is made non-editable again after every update. The
// CardFieldPlugin is what keeps the caret out; this keeps the browser from
// treating a closed field as a text box.
function useCardFieldMount(editor: LexicalEditor, nodeKey: NodeKey, name: string, isOpen: boolean, proseClass: boolean) {
    const targetRef = React.useRef<HTMLDivElement>(null);

    React.useLayoutEffect(() => {
        const target = targetRef.current;
        if (target === null) {
            return;
        }
        let container: HTMLElement | null = null;
        const mount = () => {
            // a field created after the card first rendered gets a new container
            container = mountSlotContainer(editor, nodeKey, name, target) ?? container;
            // An editing host keeps typed spaces as spaces only with this
            // style, which Lexical gives an editor's root element. A card's
            // own styles set `white-space: normal` around the field, and the
            // browser then types a non-breaking space at the end of a line.
            if (container !== null && container.style.whiteSpace !== 'pre-wrap') {
                container.style.whiteSpace = 'pre-wrap';
                container.style.wordBreak = 'break-word';
            }
            // The editor's text styles go on the parent of the paragraphs, as
            // on a nested editor's root element: the container of a field of
            // one paragraph. A longer field's own element has them.
            container?.classList.toggle('kg-prose', proseClass);
            const contentEditable = isOpen && editor.isEditable() ? 'true' : 'false';
            if (container !== null && container.getAttribute('contenteditable') !== contentEditable) {
                container.contentEditable = contentEditable;
            }
        };
        mount();
        const unregister = mergeRegister(
            editor.registerUpdateListener(mount),
            editor.registerEditableListener(mount)
        );
        return () => {
            unregister();
            if (container !== null) {
                unmountSlotContainer(editor, nodeKey, container);
            }
        };
    }, [editor, nodeKey, name, isOpen, proseClass]);

    return targetRef;
}

// Selects the card when one of its fields stops being shown while the caret
// is in it, as the call to action's label does when its setting is switched
// off. The caret would otherwise be left in an element that isn't on screen:
// the browser's focus falls to the page, and the next thing the editor does
// with the selection deselects the card. A nested editor with
// `hasSettingsPanel` selects its card when it loses the focus, which covers
// this.
function useCaretHandBackOnUnmount(editor: LexicalEditor, nodeKey: NodeKey, name: string) {
    React.useEffect(() => {
        return () => {
            editor.update(() => {
                const field = $getSelectedCardField();
                if (field !== null && field.card.getKey() === nodeKey && field.name === name) {
                    const selection = $createNodeSelection();
                    selection.add(nodeKey);
                    $setSelection(selection);
                }
            }, {tag: 'history-merge'});
        };
    }, [editor, nodeKey, name]);
}

// Whether a field kept in a slot has no content, kept up to date as the
// document changes, by this user or a collaborator. With `isSlot` false the
// field is in a nested editor, and this neither listens nor reads.
export function useIsSlotFieldEmpty(editor: LexicalEditor, nodeKey: NodeKey, name: string, isSlot = true): boolean {
    const subscribe = React.useCallback((onChange: () => void) => {
        return isSlot ? editor.registerUpdateListener(onChange) : () => {};
    }, [editor, isSlot]);

    return React.useSyncExternalStore(subscribe, () => {
        return !isSlot || editor.getEditorState().read(() => {
            const card = $getNodeByKey(nodeKey);
            return card === null || $isCardFieldEmpty(card, name);
        });
    });
}

// What the keyboard does for a caption kept in a slot. It is the counterpart
// of CaptionPlugin in KoenigCaptionEditor, which does the same for a caption
// kept in a nested editor.
function useCaptionKeys(editor: LexicalEditor, nodeKey: NodeKey, name: string, isCaption: boolean, isSelected: boolean) {
    React.useEffect(() => {
        if (!isCaption) {
            return;
        }

        // The card to hand the selection back to, when the caret is in this caption
        const $cardHoldingCaret = () => {
            const field = $getSelectedCardField();
            return field !== null && field.card.getKey() === nodeKey && field.name === name ? field.card : null;
        };
        // Koenig's own handlers then see a selected card, and move on from it
        // or leave it selected as they do for any card
        const $handBackToCard = () => {
            const card = $cardHoldingCaret();
            if (card !== null) {
                $selectDecoratorNode(card);
                // a selected card has no caret, so the browser's focus goes
                // back to the editor as it does when a card is selected
                editor.getRootElement()?.focus({preventScroll: true});
            }
            return false;
        };

        return mergeRegister(
            // Typing while the card is selected types into the caption: the
            // caret moves there before the browser inserts the key's text
            editor.registerCommand(KEY_DOWN_COMMAND, (event) => {
                if (!isSelected || !editor.isEditable() || !$isNodeSelection($getSelection())) {
                    return false;
                }
                if (isHTMLElement(event.target) && event.target.matches('input, textarea')) {
                    return false;
                }
                // only printable keys
                if (event.key.length !== 1 || event.ctrlKey || event.metaKey || event.altKey) {
                    return false;
                }
                const card = $getNodeByKey(nodeKey);
                const value = card === null ? null : $getCardFieldValue(card, name);
                if (value === null) {
                    return false;
                }
                value.selectEnd();
                return true;
            }, COMMAND_PRIORITY_HIGH),
            editor.registerCommand(KEY_ARROW_UP_COMMAND, event => !event?.shiftKey && $handBackToCard(), COMMAND_PRIORITY_HIGH),
            editor.registerCommand(KEY_ARROW_DOWN_COMMAND, event => !event?.shiftKey && $handBackToCard(), COMMAND_PRIORITY_HIGH),
            editor.registerCommand(KEY_ESCAPE_COMMAND, $handBackToCard, COMMAND_PRIORITY_HIGH)
        );
    }, [editor, nodeKey, name, isCaption, isSelected]);
}

export interface KoenigCardFieldSlotProps {
    name: string;
    definition: CardFieldDefinition;
    placeholderText?: string;
    placeholderClassName?: string;
    textClassName?: string;
    dataTestId?: string;
    autoFocus?: boolean;
    useDefaultClasses?: boolean;
}

// A field kept in a slot, edited as part of the main document. It renders the
// wrapper elements KoenigNestedEditor does, so the card's styles apply
// unchanged.
//
// A drag that starts in the field selects text and doesn't move the card
// (`data-koenig-dnd-disabled`), as in a nested editor.
//
// The field can hold the caret only while its card is being edited; the
// CardFieldPlugin keeps it out otherwise. A caption can hold it whenever the
// card shows the caption, and is styled as KoenigCaptionEditor styles one.
const KoenigCardFieldSlot = ({name, definition, placeholderText, placeholderClassName = '', textClassName = '', dataTestId, autoFocus = false, useDefaultClasses = true}: KoenigCardFieldSlotProps) => {
    const [editor] = useLexicalComposerContext();
    const {nodeKey, isEditing, isSelected} = React.useContext(CardContext);
    const {darkMode} = React.useContext(KoenigComposerContext);
    const isCaption = !!definition.caption;
    const targetRef = useCardFieldMount(editor, nodeKey, name, isCaption || isEditing, useDefaultClasses && !!definition.singleParagraph);
    const isEmpty = useIsSlotFieldEmpty(editor, nodeKey, name);
    useCaptionKeys(editor, nodeKey, name, isCaption, isSelected);
    useCaretHandBackOnUnmount(editor, nodeKey, name);

    // Put the caret in the field when the card starts being edited, unless it
    // is already in one of the card's fields. Where the caret is gets read
    // before the caret is moved, so of several fields that ask for it the last
    // has it, as the last nested editor to take the focus keeps it.
    React.useEffect(() => {
        if (!isEditing || !autoFocus) {
            return;
        }
        const isCaretInCard = editor.getEditorState().read(() => $getSelectedCardField()?.card.getKey() === nodeKey);
        if (isCaretInCard) {
            return;
        }
        editor.update(() => {
            const card = $getNodeByKey(nodeKey);
            const value = card === null ? null : $getCardFieldValue(card, name);
            value?.selectEnd();
        }, {tag: 'history-merge'});
    }, [autoFocus, editor, isEditing, name, nodeKey]);

    if (isCaption) {
        return (
            <div className={`koenig-lexical koenig-lexical-caption ${darkMode ? 'dark' : ''}`} data-testid={dataTestId} data-koenig-dnd-disabled>
                <div ref={targetRef} data-kg="editor" />
                {isEmpty && (
                    <div className="pointer-events-none absolute left-0 top-0 !m-0 min-w-full cursor-text font-sans text-sm font-normal leading-[24px] tracking-wide text-grey-500 dark:text-grey-800">
                        {placeholderText ?? 'Type here'}
                    </div>
                )}
            </div>
        );
    }

    return (
        <div
            className={`${useDefaultClasses ? 'koenig-lexical' : ''} kg-inherit-styles ${darkMode ? 'dark' : ''} ${textClassName}`}
            data-testid={dataTestId}
            data-koenig-dnd-disabled
        >
            <div ref={targetRef} data-kg="editor" />
            {isEmpty && (
                <div className="placeholder not-kg-prose pointer-events-none h-0 cursor-text overflow-visible">
                    <div className={`line-clamp-1 translate-y-[-100%] xs:overflow-visible ${placeholderClassName}`}>{placeholderText ?? ''}</div>
                </div>
            )}
        </div>
    );
};

export default KoenigCardFieldSlot;
