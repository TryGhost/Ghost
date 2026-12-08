import { mergeRegister } from '@lexical/utils';
import { $isKoenigCard } from '@tryghost/kg-default-nodes';
import {
  $createMissingCardFields,
  $restrictCardFieldBlocks,
  CardFieldBlocksNode,
  getCardFieldDefinitions,
} from './card-fields.js';
import { registerCardFieldBehaviours } from './behaviours.js';
import { getRegisteredNodeClasses } from './lexical-internals.js';
import type { Klass, LexicalEditor, LexicalNode } from 'lexical';

// Makes an editor that keeps card fields in slots give every card its fields
// as soon as the card is in the document, however it was created (see
// $createMissingCardFields), keep each longer field to the blocks it allows,
// and follow the behaviours its fields declare. The browser editor and the
// server register the same rules, so a stored post becomes the same document
// on both.
export function registerCardFields(editor: LexicalEditor): () => void {
  const cardClasses = [...getRegisteredNodeClasses(editor)]
    .map(([, { klass }]) => klass as Klass<LexicalNode>)
    .filter((klass) => Object.keys(getCardFieldDefinitions(klass)).length > 0);

  return mergeRegister(
    ...cardClasses.map((klass) =>
      editor.registerNodeTransform(klass, (card) => {
        if ($isKoenigCard(card)) {
          $createMissingCardFields(card);
        }
      }),
    ),
    editor.registerNodeTransform(CardFieldBlocksNode, $restrictCardFieldBlocks),
    registerCardFieldBehaviours(editor),
  );
}
