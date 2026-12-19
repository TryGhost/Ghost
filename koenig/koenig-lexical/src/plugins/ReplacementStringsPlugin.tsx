import {TextNode} from 'lexical';
import {useEffect} from 'react';
import {useLexicalComposerContext} from '@lexical/react/LexicalComposerContext';
import type {CardFieldBehaviour} from '../utils/card-fields';
import type {LexicalNode} from 'lexical';

function replacementStringTransform(node: TextNode, $isInField: (node: LexicalNode) => boolean) {
    if (node.hasFormat('code')) { // prevent infinite loop
        return;
    }
    const textContent = node.getTextContent();
    // const replacementString = textContent.match(/{.*?}/)?.[0];
    const replacementString = textContent.match(/\{(\w*?)(?:,? *"(.*?)")?\}/)?.[0];

    if (!replacementString || !$isInField(node)) {
        return;
    }
    // split the text content into an array including the matched string
    const splitContent = textContent.split(/({.*?})/g).filter(e => e !== '');

    // create a new text node for each string in the array
    splitContent.reverse().forEach((text) => {
        const newNode = new TextNode(text);
        if (text === replacementString) {
            newNode.setFormat('code');
            newNode.select();
        }
        node.insertAfter(newNode);
    });
    node.remove();
}

// Text typed as `{first_name}` or `{first_name, "there"}` becomes a
// replacement string, shown as code. A card field declares this as one of its
// behaviours; an editor whose whole content has them uses the plugin below.
export const replacementStrings: CardFieldBehaviour = (editor, $isInField) => {
    return editor.registerNodeTransform(TextNode, node => replacementStringTransform(node, $isInField));
};

const $everyNode = () => true;

export default function ReplacementStringsPlugin() {
    const [editor] = useLexicalComposerContext();
    useEffect(() => replacementStrings(editor, $everyNode), [editor]);
    return null;
}
