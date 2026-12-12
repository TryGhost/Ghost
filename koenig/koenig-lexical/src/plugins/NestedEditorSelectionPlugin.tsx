import React from 'react';
import {$setSelection} from 'lexical';
import {useLexicalComposerContext} from '@lexical/react/LexicalComposerContext';

// A nested editor keeps its last selection after focus moves back to the main
// editor. When its card leaves the DOM and comes back, for example when an
// undo restores a deleted card, Lexical puts the browser's selection back into
// the nested editor, which takes the selection away from the restored card.
//
// The nested editor drops its selection as it unmounts. React cleans up this
// plugin before the content-editable rendered after it, and Lexical commits
// the queued update when the content-editable unmounts. That commit must not
// hold a selection: the card editors share the main editor's undo history,
// and a selection-only commit from a card editor replaces the history's latest
// entry, so undoing a card's deletion would restore the card editor instead.
export default function NestedEditorSelectionPlugin() {
    const [editor] = useLexicalComposerContext();

    React.useLayoutEffect(() => {
        return () => {
            editor.update(() => {
                $setSelection(null);
            }, {tag: 'history-merge'});
        };
    }, [editor]);

    return null;
}
