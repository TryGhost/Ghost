import {INTERNAL_getActiveEditorState} from 'lexical';
import type {EditorState, LexicalEditor} from 'lexical';

// Lexical does not expose public APIs for a few editor relationships and node
// registry details that Koenig needs. Keep those private-field reads isolated
// here so version-specific assumptions are named and easy to audit when
// upgrading Lexical.

export function getParentEditor(editor: LexicalEditor): LexicalEditor | null {
    return editor._parentEditor ?? null;
}

export function getPendingEditorState(editor: LexicalEditor): EditorState | null {
    return editor._pendingEditorState ?? null;
}

export function getRegisteredNodeClasses(editor: LexicalEditor): Iterable<[string, {klass: unknown}]> {
    return editor._nodes;
}

// Runs `fn` on the editor state being read or updated, with `editor` as the
// active editor. Lexical's HTML export needs an active editor, and
// `editorState.toJSON()`, which runs every node's `exportJSON`, has none unless
// its caller passes one.
export function $readWithEditor<T>(editor: LexicalEditor, fn: () => T): T {
    const editorState = INTERNAL_getActiveEditorState();
    if (editorState === null) {
        throw new Error('$readWithEditor can only be used while an editor state is being read or updated');
    }
    return editorState.read(fn, {editor});
}
