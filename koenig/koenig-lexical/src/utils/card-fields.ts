import generateEditorState from './generateEditorState';
import {
    $getNodeByKey,
    $getSelection,
    $getSlotFrame,
    $getSlotHost,
    $getSlotNameWithinHost,
    $isElementNode,
    $isRangeSelection,
    defineExtension,
    getTextDirection
} from 'lexical';
import {$isKoenigCard} from '@tryghost/kg-default-nodes';
import {getPeerDependencyFromEditor} from '@lexical/extension';
import {isEditorEmpty} from './isEditorEmpty';
import type {BaseSelection, EditorState, ElementNode, Klass, LexicalEditor, LexicalNode, LexicalNodeReplacement} from 'lexical';
import type {CleanBasicHtmlOptions} from '@tryghost/kg-clean-basic-html';
import type {KoenigCard} from '@tryghost/kg-default-nodes';

// A card field is a rich-text field of a card, such as a callout's text or a
// toggle's heading. A card lists its fields once, in a static `cardFields` on
// its node class (see withCardFields), and shows each with <KoenigCardField>.
//
// A field's content is kept in a nested editor owned by the card's node, and
// the card saves it as HTML. The nested editor itself is
// utils/nested-editors.ts and <KoenigNestedEditor>; this file is the field
// model, and what a card does with a field without rendering it.
//
// A field's content can instead be a slot: a Lexical named slot on the card's
// node, named after the card property it replaces (`calloutText`). A slot is
// part of the main document, so the main editor's plugins meet its text and
// have to know it is a card's. This file has what they ask ($getCardFieldOf,
// isCardFieldElement). Nothing makes a slot yet, so every answer is "no".

export type CardFieldMode = 'nested' | 'slots';

export interface CardFieldDefinition {
    // The nodes the field's content can be made of. The field's nested editor
    // is built with them.
    nodes: ReadonlyArray<Klass<LexicalNode> | LexicalNodeReplacement>;
    // How the field's saved HTML is cleaned
    html: CleanBasicHtmlOptions;
    // The field is one paragraph. Otherwise it is any number of paragraphs,
    // and of lists when `nodes` has them.
    singleParagraph?: boolean;
    // What Enter does in the field, other than a new paragraph: leave the card
    // for a new paragraph after it, or move to another field of the card
    enter?: 'leaveCard' | {focusField: string};
    // The field is the card's caption. A caption can be edited whenever its
    // card shows it, not only while the card is being edited: typing on the
    // selected card starts it, and the up and down arrows and Escape hand the
    // selection back to the card. Use captionField() to declare one.
    caption?: boolean;
    // What the field of a card created without content for it starts with,
    // such as the greeting in a new email card
    defaultHtml?: string;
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
// accepted. An editor that holds more than the field, such as the email
// editor, whose whole content has replacement strings, says which of its
// nodes the rule covers.
export type CardFieldBehaviour = (editor: LexicalEditor, $isInField: (node: LexicalNode) => boolean) => () => void;

// The format toolbar buttons a card's field doesn't offer
export function getCardFieldHiddenFormats(card: LexicalNode, name: string): ReadonlyArray<string> {
    const hiddenFormats = getCardFieldDefinitions(card.constructor)[name]?.hiddenFormats ?? [];
    return typeof hiddenFormats === 'function' ? hiddenFormats(card as KoenigCard) : hiddenFormats;
}

export type CardFieldDefinitions = Record<string, CardFieldDefinition>;

// A field kept in a slot
export interface CardField {
    card: KoenigCard;
    name: string;
    // The slot's value, which holds the field's content
    value: ElementNode;
    definition: CardFieldDefinition;
}

// The fields a card class has, by name. Empty for a card that doesn't declare
// its fields, and for a node that is no card.
export function getCardFieldDefinitions(cardClass: unknown): CardFieldDefinitions {
    return (cardClass as {cardFields?: CardFieldDefinitions}).cardFields ?? {};
}

// An editor built with this extension keeps card fields in slots. It is the
// one place the choice is recorded, and nodes and plugins ask the editor
// whether it is there. An editor built any other way, such as a headless one,
// keeps fields in nested editors. No editor is built with it yet.
export const CARD_FIELD_SLOTS_EXTENSION_NAME = '@tryghost/koenig-lexical/CardFieldSlots';

export const CardFieldSlotsExtension = defineExtension({
    name: CARD_FIELD_SLOTS_EXTENSION_NAME
});

export function getCardFieldMode(editor: LexicalEditor): CardFieldMode {
    return getPeerDependencyFromEditor<typeof CardFieldSlotsExtension>(editor, CARD_FIELD_SLOTS_EXTENSION_NAME) ? 'slots' : 'nested';
}

// The nested editor that holds a field, or null when the card has no such field
export function getNestedFieldEditor(card: object, name: string): LexicalEditor | null {
    return ((card as Record<string, unknown>)[`__${name}Editor`] as LexicalEditor | undefined) ?? null;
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
// slot, and isCardFieldElement asks the editor first.
export function $getCardFieldOf(node: LexicalNode): CardField | null {
    const value = $getSlotFrame(node);
    if (!$isElementNode(value)) {
        return null;
    }
    const card = $getSlotHost(value);
    const name = $getSlotNameWithinHost(value);
    if (!$isKoenigCard(card) || name === null) {
        return null;
    }
    const definition = getCardFieldDefinitions(card.constructor)[name];
    return definition ? {card, name, value, definition} : null;
}

// The card field the selection is in. Lexical keeps a selection inside the
// field it starts in, so the anchor decides.
export function $getSelectedCardField(selection: BaseSelection | null = $getSelection()): CardField | null {
    return $isRangeSelection(selection) ? $getCardFieldOf(selection.anchor.getNode()) : null;
}

// Makes exported HTML the HTML a card saves. Lexical's HTML export leaves a
// block's text direction out and marks the line break it adds after a trailing
// one. Saved card HTML carries the direction and not the marker; see
// generateNestedEditorHtml for why.
export function finishCardHtml(container: HTMLElement): string {
    for (const block of container.children) {
        const direction = getTextDirection(block.textContent ?? '');
        if (direction && !block.hasAttribute('dir')) {
            block.setAttribute('dir', direction);
        }
    }
    for (const lineBreak of container.querySelectorAll('[data-lexical-managed-linebreak]')) {
        lineBreak.removeAttribute('data-lexical-managed-linebreak');
    }
    return container.innerHTML;
}

// The three things a card does with a field without rendering it. A card's
// own code goes through these and never reaches for the nested editor.

// Whether a field has no content
export function $isCardFieldEmpty(card: LexicalNode, name: string): boolean {
    const nestedEditor = getNestedFieldEditor(card, name);
    // the state a nested editor is about to commit, which after an undo
    // is not the one it has
    return nestedEditor === null || isEditorEmpty(nestedEditor);
}

// Replaces a field's content with `html`, as the Unsplash selector does with
// a photo's credit
export function $setCardFieldContent(card: KoenigCard, name: string, html: string): void {
    const nestedEditor = getNestedFieldEditor(card, name);
    // the property is only what the card was created with; the nested editor
    // holds the content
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
    nestedEditor?.focus();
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
