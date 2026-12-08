import generateEditorState from './generateEditorState';
import {
    $getCardFieldOf as $getCardFieldModelOf,
    $getCardFieldValue,
    $getSelectedCardField as $getSelectedCardFieldModel,
    $isCardFieldSlotEmpty,
    getCardFieldMode,
    getCardFieldDefinitions as getCardFieldModelDefinitions,
    getNestedFieldEditor
} from '@tryghost/kg-card-fields';
import {$getNodeByKey, $getSelection} from 'lexical';
import {isEditorEmpty} from './isEditorEmpty';
import type {BaseSelection, EditorState, LexicalEditor, LexicalNode} from 'lexical';
import type {CardField as CardFieldModel, CardFieldDefinition as CardFieldModelDefinition} from '@tryghost/kg-card-fields';
import type {KoenigCard} from '@tryghost/kg-default-nodes';

// A card field is a rich-text field of a card, such as a callout's text or a
// toggle's heading. A card lists its fields once, in a static `cardFields` on
// its node class (see withCardFields), and shows each with <KoenigCardField>.
//
// A field's content is kept in one of two places, decided for the whole editor
// when the editor is created:
//
// - a nested editor owned by the card's node, as Koenig has always done;
// - a slot: a Lexical named slot on the card's node, named after the card
//   property it replaces (`calloutText`). A slot is part of the main document,
//   so it shares the document's undo history and, under collaboration, its
//   Y.Doc.
//
// The card saves the same HTML either way, so a post saved by one kind of
// editor opens in the other.
//
// What a field stores, and the codec between a slot and its HTML, is in
// @tryghost/kg-card-fields, which the server uses too. This file adds what
// only the editor knows: what a field does while it is edited, and where the
// browser's focus is. The nested-editor side is utils/nested-editors.ts and
// <KoenigNestedEditor>, unchanged.

export {
    $createMissingCardFields,
    $getActiveCardFieldMode,
    $getCardFieldHtml,
    $getCardFieldText,
    $getCardFieldValue,
    $isCardFieldBlocksNode,
    $moveSelectionOutOfCardFields,
    $restrictCardFieldBlocks,
    $setCardFieldHtml,
    CARD_FIELD_SLOTS_EXTENSION_NAME,
    CardFieldBlocksNode,
    CardFieldSlotsExtension,
    finishCardHtml,
    getCardFieldMode,
    getNestedFieldEditor,
    withoutSerializedSlots
} from '@tryghost/kg-card-fields';
export type {CardFieldMode} from '@tryghost/kg-card-fields';

// A field as the editor knows it: what it stores, and what it does while it
// is edited
export interface CardFieldDefinition extends CardFieldModelDefinition {
    // What Enter does in the field, other than a new paragraph: leave the card
    // for a new paragraph after it, or move to another field of the card
    enter?: 'leaveCard' | {focusField: string};
    // The field is the card's caption. A caption can be edited whenever its
    // card shows it, not only while the card is being edited: typing on the
    // selected card starts it, and the up and down arrows and Escape hand the
    // selection back to the card. Use captionField() to declare one.
    caption?: boolean;
    // The format toolbar buttons the field doesn't offer, such as bold in a
    // heading that is bold already. A function when the card decides.
    hiddenFormats?: ReadonlyArray<string> | ((card: KoenigCard) => ReadonlyArray<string>);
    // Rules the field's content follows as it is edited, beyond what `nodes`
    // allows; see CardFieldBehaviour
    behaviours?: ReadonlyArray<CardFieldBehaviour>;
}

// A rule that a field's content follows as it is edited, such as the email
// cards turning `{first_name}` into a replacement string. It is what a plugin
// inside a card's nested editor used to be.
//
// A behaviour registers itself on the editor that holds the field's content
// and returns what unregisters it. It acts only on nodes `$isInField` accepts.
// A nested editor holds one field and nothing else, so there every node is
// accepted. The main editor holds the whole document, and a field kept in a
// slot is part of it, so there the behaviour is registered once and accepts
// the nodes of the fields that declare it.
export type CardFieldBehaviour = (editor: LexicalEditor, $isInField: (node: LexicalNode) => boolean) => () => void;

export type CardFieldDefinitions = Record<string, CardFieldDefinition>;

// A field kept in a slot
export type CardField = CardFieldModel<CardFieldDefinition>;

// The fields a card class has, by name. Empty for a card that doesn't declare
// its fields, and for a node that is no card. Every card class in this editor
// is built by withCardFields, so its definitions are the editor's kind.
export function getCardFieldDefinitions(cardClass: unknown): CardFieldDefinitions {
    return getCardFieldModelDefinitions(cardClass);
}

// The format toolbar buttons a card's field doesn't offer
export function getCardFieldHiddenFormats(card: LexicalNode, name: string): ReadonlyArray<string> {
    const hiddenFormats = getCardFieldDefinitions(card.constructor)[name]?.hiddenFormats ?? [];
    return typeof hiddenFormats === 'function' ? hiddenFormats(card as KoenigCard) : hiddenFormats;
}

// What a nested editor held when its card was created, which the
// collaboration plugin wants when the shared document has no content yet
export function getNestedFieldInitialState(card: LexicalNode, name: string): EditorState | undefined {
    return (card as unknown as Record<string, unknown>)[`__${name}EditorInitialState`] as EditorState | undefined;
}

// The card field a node is in, or null for a node anywhere else in the document.
//
// This and isCardFieldElement are what the main editor's plugins ask before
// they treat a field differently from the body. In an editor that keeps
// fields in nested editors both always answer "no", so those plugins behave
// there exactly as they did before fields could be slots: no node is in a
// slot, because $setCardFieldHtml is the only thing that makes one and it
// makes none there, and isCardFieldElement asks the editor first.
export function $getCardFieldOf(node: LexicalNode): CardField | null {
    return $getCardFieldModelOf(node);
}

// The card field the selection is in. Lexical keeps a selection inside the
// field it starts in, so the anchor decides.
export function $getSelectedCardField(selection: BaseSelection | null = $getSelection()): CardField | null {
    return $getSelectedCardFieldModel(selection);
}

// The three things a card does with a field without rendering it. Each works
// for a field in a nested editor and for a field in a slot, so a card's own
// code never asks which it has.

// Whether a field has no content
export function $isCardFieldEmpty(card: LexicalNode, name: string): boolean {
    const nestedEditor = getNestedFieldEditor(card, name);
    if (nestedEditor !== null) {
        // the state a nested editor is about to commit, which after an undo
        // is not the one it has
        return isEditorEmpty(nestedEditor);
    }
    return $isCardFieldSlotEmpty(card, name);
}

// Replaces a field's content with `html`, as the Unsplash selector does with
// a photo's credit
export function $setCardFieldContent(card: KoenigCard, name: string, html: string): void {
    const nestedEditor = getNestedFieldEditor(card, name);
    // with a slot the property is the slot; with a nested editor it is only
    // what the card was created with, and the editor holds the content
    (card as unknown as Record<string, unknown>)[name] = html;
    if (nestedEditor !== null) {
        nestedEditor.setEditorState(generateEditorState({editor: nestedEditor, initialHtml: html}));
    }
}

// Puts the caret in a field of the card with the given key
export function focusCardField(editor: LexicalEditor, cardKey: string, name: string): void {
    const nestedEditor = editor.getEditorState().read(() => {
        const card = $getNodeByKey(cardKey);
        return card === null ? null : getNestedFieldEditor(card, name);
    });
    if (nestedEditor !== null) {
        nestedEditor.focus();
        return;
    }
    editor.update(() => {
        const card = $getNodeByKey(cardKey);
        const value = card === null ? null : $getCardFieldValue(card, name);
        value?.selectEnd();
    });
}

// Whether an element is the container Lexical renders one of this editor's
// card fields into. The browser focuses that container, not the editor's root
// element, while the caret is in the field.
export function isCardFieldElement(editor: LexicalEditor, element: Element | null): boolean {
    return getCardFieldMode(editor) === 'slots'
        && element !== null
        && element.hasAttribute('data-lexical-slot')
        && element.closest('[data-lexical-editor]') === editor.getRootElement();
}

// Whether an element is inside a card field of this editor that can take the
// caret. A click there belongs to the field's text, as a click in a nested
// editor belongs to that editor.
export function isInOpenCardField(editor: LexicalEditor, element: Element | null): boolean {
    const container = element?.closest('[data-lexical-slot]') ?? null;
    return isCardFieldElement(editor, container) && container?.getAttribute('contenteditable') === 'true';
}

// Whether the browser's focus is on the editor's content: its root element, or
// one of its card fields. When it is not, the focus is on a card's own control,
// such as an input, CodeMirror or a nested editor, or outside the editor.
export function isEditorContentFocused(editor: LexicalEditor): boolean {
    const active = document.activeElement;
    return active === editor.getRootElement() || isCardFieldElement(editor, active);
}
