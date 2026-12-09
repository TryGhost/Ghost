// eslint-disable-next-line camelcase -- Lexical's name
import { INTERNAL_getActiveEditorState } from 'lexical';
import type { LexicalEditor } from 'lexical';

// Lexical has no public API for these two things. The reads of its internals
// are kept here so they are named and easy to audit when Lexical is upgraded.

// The node classes an editor was built with
export function getRegisteredNodeClasses(
  editor: LexicalEditor,
): Iterable<[string, { klass: unknown }]> {
  return editor._nodes;
}

// Runs `fn` on the editor state being read or updated, with `editor` as the
// active editor. Lexical's HTML export needs an active editor, and
// `editorState.toJSON()`, which runs every node's `exportJSON`, has none unless
// its caller passes one.
export function $readWithEditor<T>(editor: LexicalEditor, fn: () => T): T {
  const editorState = INTERNAL_getActiveEditorState();
  if (editorState === null) {
    throw new Error(
      '$readWithEditor can only be used while an editor state is being read or updated',
    );
  }
  return editorState.read(fn, { editor });
}
