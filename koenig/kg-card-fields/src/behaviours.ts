import { mergeRegister } from '@lexical/utils';
import { TextNode } from 'lexical';
import { $getCardFieldOf, getCardFieldDefinitions } from './card-fields.js';
import { getRegisteredNodeClasses } from './lexical-internals.js';
import type { CardFieldBehaviour } from './card-fields.js';
import type { LexicalEditor, LexicalNode } from 'lexical';

function replacementStringTransform(node: TextNode, $isInField: (node: LexicalNode) => boolean) {
  // prevent infinite loop
  if (node.hasFormat('code')) {
    return;
  }
  const textContent = node.getTextContent();
  const replacementString = textContent.match(/\{(\w*?)(?:,? *"(.*?)")?\}/)?.[0];

  if (!replacementString || !$isInField(node)) {
    return;
  }
  // split the text content into an array including the matched string
  const splitContent = textContent.split(/({.*?})/g).filter((e) => e !== '');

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

// Text written as `{first_name}` or `{first_name, "there"}` becomes a
// replacement string, shown and saved as code. It applies to text as it is
// typed and to the text of a stored post when the post is opened.
export const replacementStrings: CardFieldBehaviour = (editor, $isInField) => {
  return editor.registerNodeTransform(TextNode, (node) =>
    replacementStringTransform(node, $isInField),
  );
};

// Each behaviour that a field of a registered card declares, registered once
// on this editor for the nodes of the fields that declare it; see
// CardFieldBehaviour.
export function registerCardFieldBehaviours(editor: LexicalEditor): () => void {
  const behaviours = new Set<CardFieldBehaviour>();
  for (const [, { klass }] of getRegisteredNodeClasses(editor)) {
    for (const definition of Object.values(getCardFieldDefinitions(klass))) {
      definition.behaviours?.forEach((behaviour) => behaviours.add(behaviour));
    }
  }

  return mergeRegister(
    ...[...behaviours].map((behaviour) => {
      return behaviour(
        editor,
        (node) => $getCardFieldOf(node)?.definition.behaviours?.includes(behaviour) ?? false,
      );
    }),
  );
}
