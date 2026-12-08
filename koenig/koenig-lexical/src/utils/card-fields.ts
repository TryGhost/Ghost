import generateEditorState from './generateEditorState';
import {$getNodeByKey, getTextDirection} from 'lexical';
import {isEditorEmpty} from './isEditorEmpty';
import type {CleanBasicHtmlOptions} from '@tryghost/kg-clean-basic-html';
import type {EditorState, Klass, LexicalEditor, LexicalNode, LexicalNodeReplacement} from 'lexical';
import type {KoenigCard} from '@tryghost/kg-default-nodes';

// A card field is a rich-text field of a card, such as a callout's text or a
// toggle's heading. A card lists its fields once, in a static `cardFields` on
// its node class (see withCardFields), and shows each with <KoenigCardField>.
//
// A field's content is kept in a nested editor owned by the card's node, and
// the card saves it as HTML. The nested editor itself is
// utils/nested-editors.ts and <KoenigNestedEditor>; this file is the field
// model, and what a card does with a field without rendering it.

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

// The fields a card class has, by name. Empty for a card that doesn't declare
// its fields, and for a node that is no card.
export function getCardFieldDefinitions(cardClass: unknown): CardFieldDefinitions {
    return (cardClass as {cardFields?: CardFieldDefinitions}).cardFields ?? {};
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
