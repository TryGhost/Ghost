import assert from 'assert/strict';
import { HeadingNode, QuoteNode } from '@lexical/rich-text';
import { ListItemNode, ListNode } from '@lexical/list';
import { LinkNode } from '@lexical/link';
import { DEFAULT_NODES } from '@tryghost/kg-default-nodes';
import { createHeadlessEditor } from '@lexical/headless';
import type { CreateEditorArgs, Klass, LexicalEditor, LexicalNode } from 'lexical';

export const defaultNodes: Array<Klass<LexicalNode>> = [
  // basic HTML nodes
  HeadingNode,
  LinkNode,
  ListItemNode,
  ListNode,
  QuoteNode,

  // Koenig nodes
  ...DEFAULT_NODES,
];

export const defaultEditorConfig: CreateEditorArgs = {
  nodes: defaultNodes,
  onError(e: Error) {
    throw e;
  },
};

export const createEditor = function (config?: CreateEditorArgs) {
  const editorConfig: CreateEditorArgs = Object.assign({}, defaultEditorConfig, config);
  const editor = createHeadlessEditor(editorConfig);

  return editor;
};

export const assertTransform = function (
  editor: LexicalEditor,
  registerTransforms: (editor: LexicalEditor) => void,
  before: object,
  after: object,
) {
  const serializedBefore = JSON.stringify(before);

  const beforeState = editor.parseEditorState(serializedBefore);
  editor.setEditorState(beforeState);

  // registering a transform marks the nodes it applies to dirty, so the
  // transforms run on the loaded document, as they do when an editor's plugins
  // register them after it loads
  registerTransforms(editor);

  // trigger a discrete update to make sure we're comparing finalised editor state
  // because the transforms get batched and run "async"
  editor.update(() => {}, { discrete: true });

  // compare the JSON that gets stored, which drops keys whose value is undefined
  const afterState = JSON.parse(JSON.stringify(editor.getEditorState()));

  assert.deepEqual(afterState, JSON.parse(JSON.stringify(after)));
};
