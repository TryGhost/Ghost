import {$getSelectedCardField} from '../utils/card-fields';
import {
    $getSelection,
    $isRangeSelection,
    $isTextNode
} from 'lexical';
import {getSelectedNode} from '../utils/getSelectedNode.js';
import {isDocumentEditable} from '../hooks/useIsDocumentEditable';
import {useEffect} from 'react';
import {useLexicalComposerContext} from '@lexical/react/LexicalComposerContext';

// need to detect regexp match for dashes
// const genericDashRegExp = /---?.$/; // only matches end of line, not end of word/string
const genericDashRegExp = /---?./;

function $getDashedTextNodeAtCursor() {
    const selection = $getSelection();
    // dashes in a card field stay as typed, as they did in a card's nested editor
    if (!$isRangeSelection(selection) || !selection.isCollapsed() || $getSelectedCardField(selection)) {
        return null;
    }
    const node = getSelectedNode(selection);
    if (!$isTextNode(node) || !genericDashRegExp.test(node.getTextContent())) {
        return null;
    }
    return node;
}

export const EmEnDashPlugin = () => {
    const [editor] = useLexicalComposerContext();

    // added markdown shortcut to divider card
    useEffect(() => {
        return editor.registerUpdateListener(({editorState}) => {
            // a selection change is an update too, and a read-only document's is not to be rewritten
            // don't do anything when using IME input
            if (!isDocumentEditable(editor) || editor.isComposing()) {
                return;
            }

            // Lexical commits the updates that update listeners queue together, so an
            // update queued after every change would put its history-merge tag on other
            // plugins' updates too, and undo would merge a markdown shortcut into the
            // typing before it. Only queue one when there are dashes to replace.
            if (!editorState.read(() => $getDashedTextNodeAtCursor())) {
                return;
            }

            editor.update(() => {
                const node = $getDashedTextNodeAtCursor();
                if (!node) {
                    return;
                }
                const selection = $getSelection();
                const text = node.getTextContent();

                /// ???
                const nativeSelection = window.getSelection();
                const anchorNode = nativeSelection.anchorNode;
                const rootElement = editor.getRootElement();

                if (anchorNode?.nodeType !== Node.TEXT_NODE || !rootElement.contains(anchorNode)) {
                    return;
                }

                // figure out which dash matches
                const emDashRegExp = /---([^-])/;
                const enDashRegExp = /[^-]--(\s)/;

                const emDashMatch = text.match(emDashRegExp);
                if (emDashMatch) {
                    const index = emDashMatch?.index;
                    const newText = text.slice(0,index) + '—' + text.slice(index + 3);
                    node.setTextContent(newText);
                    selection.anchor.offset = index + 2;
                    selection.focus.offset = index + 2;
                    return;
                }

                const enDashMatch = text.match(enDashRegExp);
                if (enDashMatch) {
                    const index = enDashMatch?.index;
                    const newText = text.slice(0,index + 1) + '–' + text.slice(index + 3);
                    node.setTextContent(newText);
                    selection.anchor.offset = index + 3;
                    selection.focus.offset = index + 3;
                    return;
                }

                return;
            }, {tag: 'history-merge'}); // this makes it so the transform isn't added to the undo stack - breaks undo without this
        });
    }, [editor]);

    return null;
};

export default EmEnDashPlugin;
