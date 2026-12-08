import { $appendNodeToHTML, $generateNodesFromDOM } from '@lexical/html';
import {
  $createLineBreakNode,
  $createNodeSelection,
  $createParagraphNode,
  $getEditor,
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
  getTextDirection,
} from 'lexical';
import { $isKoenigCard } from '@tryghost/kg-default-nodes';
import { buildEditorFromExtensions, getPeerDependencyFromEditor } from '@lexical/extension';
import { cleanBasicHtml } from '@tryghost/kg-clean-basic-html';
import { $readWithEditor } from './lexical-internals.js';
import { CARD_FIELD_THEME } from './theme.js';
import type { BaseSelection, Klass, LexicalEditor, LexicalNode } from 'lexical';
import type { CleanBasicHtmlOptions } from '@tryghost/kg-clean-basic-html';
import type { KoenigCard } from '@tryghost/kg-default-nodes';
import type { CardFieldNodes } from './node-sets.js';

// A card field is a rich-text field of a card, such as a callout's text or a
// toggle's heading. A card class lists its fields in a static `cardFields`
// (see withCardFieldSlots).
//
// A field's content is kept in a slot: a Lexical named slot on the card's
// node, named after the card property it replaces (`calloutText`). A slot is
// part of the main document, so it shares the document's undo history and,
// under collaboration, its Y.Doc. The card saves the slot as HTML in that
// property, so stored posts don't change.
//
// The browser editor can instead keep a card's fields in nested editors, held
// on the node as `__<name>Editor`. Everything here leaves such a field alone;
// see withCardFields in @tryghost/koenig-lexical.
//
// This file is the field model and the codec between a slot and its HTML. It
// runs wherever there is a DOM: in the browser, and on a server inside withDom.

export type CardFieldMode = 'nested' | 'slots';

export interface CardFieldDefinition {
  // The nodes the field's content can be made of. HTML is read and written
  // with them, and other blocks are kept out.
  nodes: CardFieldNodes;
  // How the field's saved HTML is cleaned
  html: CleanBasicHtmlOptions;
  // The field is one paragraph. Otherwise it is any number of paragraphs,
  // and of lists when `nodes` has them.
  singleParagraph?: boolean;
  // What the field of a card created without content for it starts with,
  // such as the greeting in a new email card
  defaultHtml?: string;
  // Rules the field's content follows beyond what `nodes` allows; see
  // CardFieldBehaviour
  behaviours?: ReadonlyArray<CardFieldBehaviour>;
}

// A rule that a field's content follows, such as the email cards turning
// `{first_name}` into a replacement string. A rule changes what the field
// saves, so it is part of the field's definition and runs wherever a post is
// loaded or edited.
//
// A behaviour registers itself on the editor that holds the field's content
// and returns what unregisters it. It acts only on nodes `$isInField` accepts.
// A nested editor holds one field and nothing else, so there every node is
// accepted. The main editor holds the whole document, and a field kept in a
// slot is part of it, so there the behaviour is registered once and accepts
// the nodes of the fields that declare it.
export type CardFieldBehaviour = (
  editor: LexicalEditor,
  $isInField: (node: LexicalNode) => boolean,
) => () => void;

export type CardFieldDefinitions<Definition extends CardFieldDefinition = CardFieldDefinition> =
  Record<string, Definition>;

// A field kept in a slot
export interface CardField<Definition extends CardFieldDefinition = CardFieldDefinition> {
  card: KoenigCard;
  name: string;
  // The slot's value: the paragraph that holds a single-paragraph field's
  // content, or the CardFieldBlocksNode that holds a longer field's blocks
  value: ElementNode;
  definition: Definition;
}

// The fields a card class has, by name. Empty for a card that doesn't declare
// its fields, and for a node that is no card.
export function getCardFieldDefinitions(cardClass: unknown): CardFieldDefinitions {
  return (cardClass as { cardFields?: CardFieldDefinitions }).cardFields ?? {};
}

// Holds the blocks of a field of several paragraphs. As a shadow root it gives
// the field ordinary block editing: Enter makes a new paragraph in the field,
// and a list in the field behaves as a list in the document does.
export class CardFieldBlocksNode extends ElementNode {
  $config() {
    return this.config('card-field-blocks', { extends: ElementNode });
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

export function $isCardFieldBlocksNode(
  node: LexicalNode | null | undefined,
): node is CardFieldBlocksNode {
  return node instanceof CardFieldBlocksNode;
}

// An editor built with this extension keeps card fields in slots. It is the
// one place the choice is recorded: nodes and plugins ask the editor whether
// it is there. An editor built any other way keeps fields in nested editors.
// The name predates this package and is kept so that existing editors and
// their dependants still find the extension.
export const CARD_FIELD_SLOTS_EXTENSION_NAME = '@tryghost/koenig-lexical/CardFieldSlots';

export const CardFieldSlotsExtension = defineExtension({
  name: CARD_FIELD_SLOTS_EXTENSION_NAME,
  nodes: [CardFieldBlocksNode],
});

export function getCardFieldMode(editor: LexicalEditor): CardFieldMode {
  return getPeerDependencyFromEditor<typeof CardFieldSlotsExtension>(
    editor,
    CARD_FIELD_SLOTS_EXTENSION_NAME,
  )
    ? 'slots'
    : 'nested';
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
  return (
    ((card as Record<string, unknown>)[`__${name}Editor`] as LexicalEditor | undefined) ?? null
  );
}

// The card field a node is in, or null for a node anywhere else in the document.
//
// In an editor that keeps fields in nested editors this always answers null:
// no node is in a slot, because $setCardFieldHtml is the only thing that makes
// one and it makes none there.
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
  return definition ? { card, name, value, definition } : null;
}

// The card field the selection is in. Lexical keeps a selection inside the
// field it starts in, so the anchor decides.
export function $getSelectedCardField(
  selection: BaseSelection | null = $getSelection(),
): CardField | null {
  return $isRangeSelection(selection) ? $getCardFieldOf(selection.anchor.getNode()) : null;
}

export function $getCardFieldValue(card: LexicalNode, name: string): ElementNode | null {
  const value = $getSlot(card, name);
  return $isElementNode(value) ? value : null;
}

// Field HTML is read and written with the node set of the field and the theme
// of the editor, so a slot saves the HTML a nested editor saves. A codec
// editor holds those settings and never has content: the main editor registers
// every node, and reading saved HTML with it would turn a stray <h2> into a
// heading inside the field. There is one per node set.
const codecEditors = new WeakMap<CardFieldNodes, LexicalEditor>();

function getCodecEditor(definition: CardFieldDefinition): LexicalEditor {
  let codecEditor = codecEditors.get(definition.nodes);
  if (codecEditor === undefined) {
    codecEditor = buildEditorFromExtensions(
      defineExtension({
        name: '@tryghost/koenig-lexical/CardFieldCodec',
        // the main editor's namespace
        namespace: 'KoenigEditor',
        nodes: [...definition.nodes],
        theme: CARD_FIELD_THEME,
        $initialEditorState: null,
      }),
    );
    codecEditors.set(definition.nodes, codecEditor);
  }
  return codecEditor;
}

// Makes exported HTML the HTML a card saves. Lexical's HTML export leaves a
// block's text direction out and marks the line break it adds after a trailing
// one. Saved card HTML carries the direction and not the marker.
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
    return (
      ((card.getLatest() as unknown as Record<string, unknown>)[`__${name}`] as
        | string
        | undefined) ?? ''
    );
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

const $isBlock = (node: LexicalNode) =>
  ($isElementNode(node) || $isDecoratorNode(node)) && !node.isInline();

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
  $setSlot(
    card,
    name,
    definition.singleParagraph
      ? $createParagraphFromHtml(html, definition)
      : $createBlocksFromHtml(html, definition),
  );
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
      const { defaultHtml = '' } = getCardFieldDefinitions(card.constructor)[name];
      $setCardFieldHtml(card, name, typeof html === 'string' && html ? html : defaultHtml);
    }
    if (html) {
      card.getWritable()[privateName] = '';
    }
  }
}

// Keeps a field of several paragraphs to the blocks its definition allows: a
// block of another kind becomes a paragraph with the same content, and a card
// is dropped. The main editor has every node, so pasted and typed content is
// corrected here.
export function $restrictCardFieldBlocks(blocks: CardFieldBlocksNode): void {
  const field = $getCardFieldOf(blocks);
  if (field === null) {
    return;
  }
  for (const child of blocks.getChildren()) {
    if (
      $isParagraphNode(child) ||
      field.definition.nodes.includes(child.constructor as Klass<LexicalNode>)
    ) {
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
    return (
      $isParagraphNode(paragraph) &&
      paragraph.getChildren().every((child) => $isTextNode(child) && child.getTextContent() === '')
    );
  });
}

// Whether a field kept in a slot, or not yet given its slot, has no content
export function $isCardFieldSlotEmpty(card: LexicalNode, name: string): boolean {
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

// WORKAROUND (Lexical 0.54): keeps Lexical's `$slots` out of a card's saved
// JSON. A card saves each field as HTML, as it always has, so the server
// renderer and stored posts stay as they are. Lexical's export adds `$slots`
// to whatever `exportJSON` returned and has no option to leave it out
// (`$exportNodeToJSON` in lexical/src/LexicalEditorState.ts), so the returned
// object ignores that one assignment.
export function withoutSerializedSlots<T extends object>(json: T): T {
  return Object.defineProperty(json, '$slots', {
    enumerable: false,
    get: () => undefined,
    set: () => {},
  });
}
