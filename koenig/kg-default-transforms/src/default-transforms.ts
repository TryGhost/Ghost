/* c8 ignore start */
import { registerDenestTransform } from './transforms/denest.js';
import { registerRemoveAlignmentTransform } from './transforms/remove-alignment.js';
import { registerMergeListNodesTransform } from './transforms/merge-list-nodes.js';
import { mergeRegister } from '@lexical/utils';
import { $createParagraphNode, ParagraphNode } from 'lexical';
import { $createHeadingNode, $createQuoteNode, HeadingNode, QuoteNode } from '@lexical/rich-text';
import { $createListItemNode, $createListNode, ListItemNode, ListNode } from '@lexical/list';
import type { LexicalEditor } from 'lexical';

export * from './transforms/denest.js';
export * from './transforms/merge-list-nodes.js';
export * from './transforms/remove-alignment.js';

// only used when rendering so not registered by default
export * from './transforms/remove-at-link-nodes.js';
/* c8 ignore stop */

// Koenig's node replacements set `withKlass`, so a transform registered on
// HeadingNode or QuoteNode also runs on ExtendedHeadingNode and ExtendedQuoteNode.
//
// Registering a transform marks the existing nodes of its type dirty so the
// transform runs on them. Lexical 0.22 finds those nodes in the last committed
// editor state, so registering the transforms one at a time lets an earlier
// transform remove a node that a later registration then marks dirty, which
// throws. Registering them all in one update marks every node before any
// transform runs, and runs the transforms in a single pass.
/* c8 ignore next */
export function registerDefaultTransforms(editor: LexicalEditor) {
  let unregister = () => {};
  editor.update(
    () => {
      unregister = mergeRegister(
        // strip unwanted alignment formats
        registerRemoveAlignmentTransform(editor, ParagraphNode),
        registerRemoveAlignmentTransform(editor, HeadingNode),
        registerRemoveAlignmentTransform(editor, QuoteNode),
        registerRemoveAlignmentTransform(editor, ListItemNode),

        // fix invalid nesting of nodes
        registerDenestTransform(editor, ParagraphNode, () => $createParagraphNode()),
        registerDenestTransform(editor, HeadingNode, (node) => $createHeadingNode(node.getTag())),
        registerDenestTransform(editor, QuoteNode, () => $createQuoteNode()),
        registerDenestTransform(editor, ListNode, (node) =>
          $createListNode(node.getListType(), node.getStart()),
        ),
        registerDenestTransform(editor, ListItemNode, () => $createListItemNode()),

        // merge adjacent lists of the same type
        registerMergeListNodesTransform(editor),
      );
    },
    // tidying a loaded document isn't an edit to undo
    { tag: 'history-merge' },
  );
  // an update started inside another update runs after it, so read the
  // cleanup function when it's called
  return () => unregister();
}
