import generateEditorState from './generateEditorState';
import {KOENIG_EDITOR_NAMESPACE} from './constants';
import {MINIMAL_NODES} from '../index.js';
import {createEditor} from 'lexical';

const BLANK_EDITOR_STATE = JSON.stringify({
    root: {
        children: [
            {
                children: [],
                direction: null,
                format: '',
                indent: 0,
                type: 'paragraph',
                version: 1
            }
        ],
        direction: null,
        format: '',
        indent: 0,
        type: 'root',
        version: 1
    }
});

// A nested editor allows only the nodes it is given. It shares the main editor's
// namespace, because Lexical pastes its own clipboard format only between
// editors with the same namespace
export function createNestedEditor(nodes = MINIMAL_NODES) {
    return createEditor({namespace: KOENIG_EDITOR_NAMESPACE, nodes});
}

export function setupNestedEditor(node, editorProperty, {editor, initialEditorState = BLANK_EDITOR_STATE, nodes = MINIMAL_NODES} = {}) {
    if (editor) {
        node[editorProperty] = editor;
    } else {
        node[editorProperty] = createNestedEditor(nodes);

        // set up a blank document with a paragraph otherwise the editor won't receive focus
        const editorState = node[editorProperty].parseEditorState(initialEditorState);
        node[editorProperty].setEditorState(editorState, {tag: 'history-merge'}); // use history merge to prevent undo clearing the initial state
    }
}

export function populateNestedEditor(node, editorProperty, html) {
    if (!html) {
        return;
    }

    const nestedEditor = node[editorProperty];
    const editorState = generateEditorState({
        editor: nestedEditor,
        initialHtml: html
    });
    
    nestedEditor.setEditorState(editorState, {tag: 'history-merge'}); // use history merge to prevent undo clearing the initial state

    // store the initial state separately as it's passed in to `<CollaborationPlugin />`
    // for use when there is no YJS document already stored
    node[`${editorProperty}InitialState`] = editorState;
}
