import defaultTheme from '../themes/default';
import generateEditorState from './generateEditorState';
import {$appendNodeToHTML, $generateNodesFromDOM} from '@lexical/html';
import {
    $createLineBreakNode,
    $createNodeSelection,
    $createParagraphNode,
    $getEditor,
    $getNodeByKey,
    $getSelection,
    $getSlot,
    $getSlotFrame,
    $getSlotHost,
    $getSlotNameWithinHost,
    $isDecoratorNode,
    $isElementNode,
    $isParagraphNode,
    $isRangeSelection,
    $isTextNode,
    $setSelection,
    $setSlot,
    ElementNode,
    defineExtension,
    getTextDirection
} from 'lexical';
import {$isKoenigCard} from '@tryghost/kg-default-nodes';
import {$readWithEditor} from './lexical-internals';
import {KOENIG_EDITOR_EXTENSIONS} from './editor-extensions';
import {KOENIG_EDITOR_NAMESPACE} from './constants';
import {buildEditorFromExtensions, getPeerDependencyFromEditor} from '@lexical/extension';
import {cleanBasicHtml} from '@tryghost/kg-clean-basic-html';
import {isEditorEmpty} from './isEditorEmpty';
import type {BaseSelection, EditorState, Klass, LexicalEditor, LexicalNode, LexicalNodeReplacement} from 'lexical';
import type {CleanBasicHtmlOptions} from '@tryghost/kg-clean-basic-html';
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
// This file is the field model and everything about slots. The nested-editor
// side is utils/nested-editors.ts and <KoenigNestedEditor>, unchanged.

export type CardFieldMode = 'nested' | 'slots';

export interface CardFieldDefinition {
    // The nodes the field's content can be made of. A nested editor is built
    // with them; a slot reads and writes HTML with them and keeps other
    // blocks out.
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
// accepted. The main editor holds the whole document, and a field kept in a
// slot is part of it, so there the behaviour is registered once and accepts
// the nodes of the fields that declare it.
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
    // The slot's value: the paragraph that holds a single-paragraph field's
    // content, or the CardFieldBlocksNode that holds a longer field's blocks
    value: ElementNode;
    definition: CardFieldDefinition;
}

// The fields a card class has, by name. Empty for a card that doesn't declare
// its fields, and for a node that is no card.
export function getCardFieldDefinitions(cardClass: unknown): CardFieldDefinitions {
    return (cardClass as {cardFields?: CardFieldDefinitions}).cardFields ?? {};
}

// Holds the blocks of a field of several paragraphs. As a shadow root it gives
// the field ordinary block editing: Enter makes a new paragraph in the field,
// and a list in the field behaves as a list in the document does.
export class CardFieldBlocksNode extends ElementNode {
    $config() {
        return this.config('card-field-blocks', {extends: ElementNode});
    }

    // The element is the parent of the field's paragraphs, as a nested
    // editor's root element is, and takes the same text styles
    createDOM(): HTMLElement {
        const element = document.createElement('div');
        element.className = 'kg-prose';
        return element;
    }

    updateDOM(): false {
        return false;
    }

    isShadowRoot(): true {
        return true;
    }
}

export function $isCardFieldBlocksNode(node: LexicalNode | null | undefined): node is CardFieldBlocksNode {
    return node instanceof CardFieldBlocksNode;
}

// An editor built with this extension keeps card fields in slots. It is the
// one place the choice is recorded: KoenigComposer adds it when its host asks
// for slots, and nodes and plugins ask the editor whether it is there. An
// editor built any other way, such as a headless one, keeps fields in nested
// editors.
export const CARD_FIELD_SLOTS_EXTENSION_NAME = '@tryghost/koenig-lexical/CardFieldSlots';

export const CardFieldSlotsExtension = defineExtension({
    name: CARD_FIELD_SLOTS_EXTENSION_NAME,
    nodes: [CardFieldBlocksNode]
});

export function getCardFieldMode(editor: LexicalEditor): CardFieldMode {
    return getPeerDependencyFromEditor<typeof CardFieldSlotsExtension>(editor, CARD_FIELD_SLOTS_EXTENSION_NAME) ? 'slots' : 'nested';
}

// The mode of the editor a node is being created in. A node is always created
// inside an update of the editor it belongs to; anywhere else there is no
// editor to ask, and nested editors are the answer that needs none.
export function $getActiveCardFieldMode(): CardFieldMode {
    try {
        return getCardFieldMode($getEditor());
    } catch {
        return 'nested';
    }
}

// The nested editor that holds a field, or null when the field is a slot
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
// slot, because $setCardFieldHtml is the only thing that makes one and it
// makes none there, and isCardFieldElement asks the editor first.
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

export function $getCardFieldValue(card: LexicalNode, name: string): ElementNode | null {
    const value = $getSlot(card, name);
    return $isElementNode(value) ? value : null;
}

// Field HTML is read and written with the node set and export settings a
// card's nested editor has, so a slot saves the HTML the nested editor saves.
// A codec editor holds those settings and never has content: the main editor
// registers every node, and reading saved HTML with it would turn a stray
// <h2> into a heading inside the field. There is one per node set.
const codecEditors = new WeakMap<CardFieldDefinition['nodes'], LexicalEditor>();

function getCodecEditor(definition: CardFieldDefinition): LexicalEditor {
    let codecEditor = codecEditors.get(definition.nodes);
    if (codecEditor === undefined) {
        codecEditor = buildEditorFromExtensions(defineExtension({
            name: '@tryghost/koenig-lexical/CardFieldCodec',
            namespace: KOENIG_EDITOR_NAMESPACE,
            nodes: [...definition.nodes],
            theme: defaultTheme,
            $initialEditorState: null,
            dependencies: KOENIG_EDITOR_EXTENSIONS
        }));
        codecEditors.set(definition.nodes, codecEditor);
    }
    return codecEditor;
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

// The HTML a card saves for a field kept in a slot. Before the slot exists the
// card still holds the HTML it was created with.
export function $getCardFieldHtml(card: LexicalNode, name: string): string {
    const value = $getCardFieldValue(card, name);
    if (value === null) {
        return ((card.getLatest() as unknown as Record<string, unknown>)[`__${name}`] as string | undefined) ?? '';
    }
    const definition = getCardFieldDefinitions(card.constructor)[name];
    const container = document.createElement('div');
    const codec = getCodecEditor(definition);
    $readWithEditor(codec, () => {
        for (const block of $isCardFieldBlocksNode(value) ? value.getChildren() : [value]) {
            $appendNodeToHTML(codec, block, container);
        }
    });
    return cleanBasicHtml(finishCardHtml(container), definition.html);
}

const $isBlock = (node: LexicalNode) => ($isElementNode(node) || $isDecoratorNode(node)) && !node.isInline();

// One paragraph holding the content of `html`. The blocks of older or imported
// HTML become lines of it.
function $createParagraphFromHtml(html: string, definition: CardFieldDefinition): ElementNode {
    const paragraph = $createParagraphNode();
    if (!html) {
        return paragraph;
    }
    const dom = new DOMParser().parseFromString(html, 'text/html');
    // a block's content becomes a line, and so does each item of a list
    const $appendLines = (nodes: LexicalNode[]) => {
        for (const node of nodes) {
            if (!$isElementNode(node) || node.isInline()) {
                paragraph.append(node);
            } else if (node.getChildren().some($isBlock)) {
                $appendLines(node.getChildren());
            } else {
                if (!paragraph.isEmpty() && !node.isEmpty()) {
                    paragraph.append($createLineBreakNode());
                }
                paragraph.append(...node.getChildren());
            }
        }
    };
    $appendLines($generateNodesFromDOM(getCodecEditor(definition), dom));
    return paragraph;
}

// The blocks of `html`, with text that has no block of its own put in a
// paragraph. A field always has a paragraph for the caret.
function $createBlocksFromHtml(html: string, definition: CardFieldDefinition): ElementNode {
    const blocks = new CardFieldBlocksNode();
    if (html) {
        const dom = new DOMParser().parseFromString(html, 'text/html');
        let paragraph: ElementNode | null = null;
        for (const node of $generateNodesFromDOM(getCodecEditor(definition), dom)) {
            if ($isBlock(node)) {
                paragraph = null;
                blocks.append(node);
            } else {
                if (paragraph === null) {
                    paragraph = $createParagraphNode();
                    blocks.append(paragraph);
                }
                paragraph.append(node);
            }
        }
    }
    if (blocks.isEmpty()) {
        blocks.append($createParagraphNode());
    }
    return blocks;
}

export function $setCardFieldHtml(card: KoenigCard, name: string, html: string): void {
    // Only an editor that keeps fields in slots gets one; see $getCardFieldOf.
    // Anywhere else the card holds the HTML, as it does before its slot exists.
    if ($getActiveCardFieldMode() !== 'slots') {
        card.getWritable()[`__${name}`] = html;
        return;
    }
    const definition = getCardFieldDefinitions(card.constructor)[name];
    $setSlot(card, name, definition.singleParagraph ? $createParagraphFromHtml(html, definition) : $createBlocksFromHtml(html, definition));
}

// Gives a card the slots it doesn't have yet, from the HTML it was created
// with, and then drops that HTML so the slot is the only copy.
//
// A card is created with HTML when a saved post is loaded, a card is pasted or
// a snippet is inserted. Its constructor can't create the slot: Lexical also
// constructs a node to clone it, and to build a card that arrives from another
// collaborator, whose slot arrives with it.
export function $createMissingCardFields(card: KoenigCard): void {
    for (const name of Object.keys(getCardFieldDefinitions(card.constructor))) {
        if (getNestedFieldEditor(card, name) !== null) {
            continue;
        }
        const privateName = `__${name}`;
        const html = card.getLatest()[privateName];
        if ($getCardFieldValue(card, name) === null) {
            const {defaultHtml = ''} = getCardFieldDefinitions(card.constructor)[name];
            $setCardFieldHtml(card, name, typeof html === 'string' && html ? html : defaultHtml);
        }
        if (html) {
            card.getWritable()[privateName] = '';
        }
    }
}

// Keeps a field of several paragraphs to the blocks its definition allows: a
// block of another kind becomes a paragraph with the same content, and a card
// is dropped. A nested editor does this by not having the other nodes; the
// main editor has every node, so pasted and typed content is corrected here.
export function $restrictCardFieldBlocks(blocks: CardFieldBlocksNode): void {
    const field = $getCardFieldOf(blocks);
    if (field === null) {
        return;
    }
    for (const child of blocks.getChildren()) {
        if ($isParagraphNode(child) || field.definition.nodes.includes(child.constructor as Klass<LexicalNode>)) {
            continue;
        }
        if ($isElementNode(child)) {
            const paragraph = $createParagraphNode();
            child.replace(paragraph, true);
        } else {
            child.remove();
        }
    }
    if (blocks.isEmpty()) {
        blocks.append($createParagraphNode());
    }
}

// Whether a slot's value has no content: nothing, or one paragraph with no
// text. It is the test a nested editor uses to show its placeholder.
function $isFieldValueEmpty(value: ElementNode): boolean {
    const paragraphs = $isCardFieldBlocksNode(value) ? value.getChildren() : [value];
    if (paragraphs.length > 1) {
        return false;
    }
    return paragraphs.every((paragraph) => {
        return $isParagraphNode(paragraph) && paragraph.getChildren().every(child => $isTextNode(child) && child.getTextContent() === '');
    });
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
    const value = $getCardFieldValue(card, name);
    return value === null ? !$getCardFieldHtml(card, name) : $isFieldValueEmpty(value);
}

// WORKAROUND (Lexical 0.54): gets the caret out of a card's fields before the
// card is removed. Lexical fails an update that removes a slot's host while
// the selection is inside the slot ("selection has been lost"), where it
// moves a selection out of any other removed node. Selecting the card first
// leaves Lexical to move on from it as it does when a selected card is
// removed. A card with nested editors never holds the main editor's caret, so
// there this does nothing.
export function $moveSelectionOutOfCardFields(card: LexicalNode): void {
    if ($getSelectedCardField()?.card.is(card)) {
        const selection = $createNodeSelection();
        selection.add(card.getKey());
        $setSelection(selection);
    }
}

// A field's text, for the word count
export function $getCardFieldText(card: LexicalNode, name: string): string {
    return $getCardFieldValue(card, name)?.getTextContent() ?? '';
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

// WORKAROUND (Lexical 0.54): keeps Lexical's `$slots` out of a card's saved
// JSON. A card saves each field as HTML, as it always has, so the server
// renderer and stored posts stay as they are. Lexical's export adds `$slots`
// to whatever `exportJSON` returned and has no option to leave it out
// (`$exportNodeToJSON` in lexical/src/LexicalEditorState.ts), so the returned
// object ignores that one assignment.
export function withoutSerializedSlots<T extends object>(json: T): T {
    return Object.defineProperty(json, '$slots', {enumerable: false, get: () => undefined, set: () => {}});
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
