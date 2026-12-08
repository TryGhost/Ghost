import { HeadlessExtension } from '@lexical/headless/HeadlessExtension';
import { buildEditorFromExtensions } from '@lexical/extension';
import { LinkNode } from '@lexical/link';
import { ListItemNode, ListNode } from '@lexical/list';
import { HeadingNode, QuoteNode } from '@lexical/rich-text';
import { createBinding, syncLexicalUpdateToYjs, syncYjsChangesToLexical } from '@lexical/yjs';
import { DEFAULT_NODES } from '@tryghost/kg-default-nodes';
import { registerDefaultTransforms } from '@tryghost/kg-default-transforms';
import {
  $createParagraphNode,
  $getRoot,
  $parseSerializedNode,
  defineExtension,
  type Klass,
  type LexicalEditor,
  type LexicalNode,
  type LexicalNodeReplacement,
  type SerializedEditorState,
  type SerializedLexicalNode,
} from 'lexical';
import { CardFieldSlotsExtension } from './card-fields.js';
import { CARD_FIELDS } from './field-table.js';
import { registerCardFields } from './register.js';
import { CARD_FIELD_THEME } from './theme.js';
import { withCardFieldSlots } from './with-card-field-slots.js';
import type { Provider } from '@lexical/yjs';
import type * as Yjs from 'yjs';
import type { CardFieldDefinitions } from './card-fields.js';

// A post edited by several people at once lives in a Yjs document that the
// browser editors share. The functions here are the server's side of that
// document: they build it from a stored post and turn it back into one, with
// no browser, so that the server can be the one party that loads and saves.
//
// The shared document mirrors the editor's node tree, cards' fields included,
// so both directions go through a Lexical editor with the same nodes and the
// same field rules as the browser editor in slots mode. A post the server
// saves is then the post a browser would have saved.
//
// Both functions read and write card-field HTML, so call them inside withDom
// where there is no DOM.
//
// Yjs breaks when a process loads two copies of it, and it ships as both an ES
// module and a CommonJS one, which count as two. Lexical's binding is an ES
// module and so uses the first. This file therefore never imports Yjs: the
// caller makes the document, and hands over the Yjs it made it with where a
// function needs more than the document. A CommonJS caller gets that copy
// with `import('yjs')`, not `require`.

// Identifies the shape of the shared document. Editors can only share a
// document if they agree on how nodes and card fields are laid out in it, so
// a server refuses a browser whose format differs. The first part changes
// when CARD_FIELDS or the layout of a field in the document changes; the
// second is the Lexical version, whose Yjs binding decides the rest.
export const COLLABORATION_FORMAT = '1-0.54.0';

type EditorNode = Klass<LexicalNode> | LexicalNodeReplacement;

function typeOf(node: EditorNode): string | null {
  return 'getType' in node ? node.getType() : null;
}

// The browser editor's nodes, without anything React: the cards of
// kg-default-nodes, each card that has fields given them in slots.
const COLLABORATION_NODES: EditorNode[] = [
  HeadingNode,
  QuoteNode,
  ListNode,
  ListItemNode,
  LinkNode,
  ...(DEFAULT_NODES as EditorNode[]).map((node) => {
    const fields = (CARD_FIELDS as Record<string, CardFieldDefinitions>)[typeOf(node) ?? ''];
    return fields
      ? (withCardFieldSlots(node as new () => LexicalNode, fields) as unknown as EditorNode)
      : node;
  }),
];

// One editor serves every call. Building an editor registers some forty node
// classes, which is most of the cost of a call, and both functions are
// synchronous, so no two calls ever use it at once. Each call starts by
// emptying it.
let sharedEditor: LexicalEditor | null = null;

function getEmptyEditor(): LexicalEditor {
  sharedEditor ??= buildEditorFromExtensions(
    defineExtension({
      name: '@tryghost/kg-card-fields/CollaborationEditor',
      namespace: 'KoenigEditor',
      nodes: COLLABORATION_NODES,
      theme: CARD_FIELD_THEME,
      $initialEditorState: null,
      dependencies: [HeadlessExtension, CardFieldSlotsExtension],
      onError(error: Error) {
        throw error;
      },
    }),
  );
  sharedEditor.update(() => $getRoot().clear(), { discrete: true });
  return sharedEditor;
}

// Lexical's binding takes the provider that carries the document to other
// people, for their carets. A server editor has no caret and nobody to show
// one to.
const NO_PROVIDER: Provider = {
  awareness: {
    getLocalState: () => null,
    getStates: () => new Map(),
    off: () => {},
    on: () => {},
    setLocalState: () => {},
    setLocalStateField: () => {},
  },
  connect: () => {},
  disconnect: () => {},
  off: () => {},
  on: () => {},
};

// Commits whatever the editor has pending. Lexical commits an update in a
// microtask unless told otherwise, and both functions here have to be done
// when they return.
function flush(editor: LexicalEditor, { skipTransforms = false } = {}): void {
  editor.update(() => {}, skipTransforms ? { discrete: true, skipTransforms } : { discrete: true });
}

// Fills an empty shared document with a stored post.
//
// The post goes through the transforms the browser editor runs when it opens
// one: Koenig's default transforms, and the creation of each card's fields
// from the HTML the card was stored with. A document always has a paragraph
// to put the caret in, as KoenigComposer gives a post stored without one.
export function seedDocument(doc: Yjs.Doc, lexical: SerializedEditorState | string): void {
  // parsed afresh either way: a node's importJSON may write to what it is given
  const stored: SerializedEditorState = JSON.parse(
    typeof lexical === 'string' ? lexical : JSON.stringify(lexical),
  );
  const editor = getEmptyEditor();
  const binding = createBinding(editor, NO_PROVIDER, 'main', doc, new Map([['main', doc]]));
  if (binding.root.getSharedType().length !== 0) {
    throw new Error('seedDocument needs an empty document: seeding one twice doubles its content');
  }

  const unregister = [
    editor.registerUpdateListener(
      ({ prevEditorState, editorState, dirtyElements, dirtyLeaves, normalizedNodes, tags }) => {
        syncLexicalUpdateToYjs(
          binding,
          NO_PROVIDER,
          prevEditorState,
          editorState,
          dirtyElements,
          dirtyLeaves,
          normalizedNodes,
          tags,
        );
      },
    ),
    registerDefaultTransforms(editor),
    registerCardFields(editor),
  ];

  try {
    editor.update(
      () => {
        const root = $getRoot();
        // the root's own properties, such as its text direction
        if (stored.root) {
          root.updateFromJSON(stored.root);
        }
        const children: SerializedLexicalNode[] = stored.root?.children ?? [];
        root.append(...children.map((child) => $parseSerializedNode(child)));
        if (root.isEmpty()) {
          root.append($createParagraphNode());
        }
      },
      { discrete: true },
    );
    flush(editor);
  } finally {
    unregister.forEach((fn) => fn());
  }
}

// The post a shared document holds, in the stored format: what a browser
// editor showing this document would save.
//
// The document is read through a copy, so nothing here can change it. `Y` is
// the Yjs module `doc` was made with.
export function readDocument(
  doc: Yjs.Doc,
  Y: Pick<typeof Yjs, 'Doc' | 'applyUpdate' | 'encodeStateAsUpdate'>,
): SerializedEditorState {
  const copy = new Y.Doc();
  const editor = getEmptyEditor();
  const binding = createBinding(editor, NO_PROVIDER, 'main', copy, new Map([['main', copy]]));

  // The binding builds its nodes from the changes it is told about, so the
  // content has to arrive after the binding is listening
  const sharedRoot = binding.root.getSharedType();
  const onChanges = (events: Parameters<typeof syncYjsChangesToLexical>[2]) => {
    syncYjsChangesToLexical(binding, NO_PROVIDER, events, false, () => {});
  };
  sharedRoot.observeDeep(onChanges);
  try {
    Y.applyUpdate(copy, Y.encodeStateAsUpdate(doc));
    // nothing is corrected on the way out: the post is saved as the document has it
    flush(editor, { skipTransforms: true });
  } finally {
    sharedRoot.unobserveDeep(onChanges);
  }

  const state = editor.getEditorState();
  // Card fields are written as HTML, which needs an editor to be active. The
  // result is what the database will hold: JSON, with no undefined values.
  return JSON.parse(JSON.stringify(state.read(() => state.toJSON(), { editor })));
}
