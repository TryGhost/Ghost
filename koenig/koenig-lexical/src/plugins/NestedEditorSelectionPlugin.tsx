import React from 'react';
import {$setSelection} from 'lexical';
import {useLexicalComposerContext} from '@lexical/react/LexicalComposerContext';

// A nested editor keeps its last selection after focus moves back to the main
// editor. When its card leaves the DOM and comes back, for example when an
// undo restores a deleted card, Lexical puts the browser's selection back into
// the nested editor, which takes the selection away from the restored card.
// The nested editor drops its selection when its content-editable unmounts.
export default function NestedEditorSelectionPlugin() {
    const [editor] = useLexicalComposerContext();

    React.useEffect(() => {
        return editor.registerRootListener((rootElement) => {
            if (rootElement === null) {
                editor.update(() => {
                    $setSelection(null);
                }, {tag: 'history-merge'});
            }
        });
    }, [editor]);

    return null;
}
