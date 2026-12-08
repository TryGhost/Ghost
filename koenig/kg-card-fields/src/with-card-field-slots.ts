import {
  $getCardFieldHtml,
  $getCardFieldText,
  $getCardFieldValue,
  $moveSelectionOutOfCardFields,
  $setCardFieldHtml,
  getNestedFieldEditor,
  withoutSerializedSlots,
} from './card-fields.js';
import type { CardFieldDefinitions } from './card-fields.js';
import type { LexicalNode } from 'lexical';

// A base card class from kg-default-nodes. Those classes take their properties
// from a map at runtime, so there is no narrower type to give one here.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type CardClass = new (...args: any[]) => any;

function findPropertyDescriptor(
  prototype: object | null,
  name: string,
): PropertyDescriptor | undefined {
  for (let object = prototype; object !== null; object = Object.getPrototypeOf(object)) {
    const descriptor = Object.getOwnPropertyDescriptor(object, name);
    if (descriptor) {
      return descriptor;
    }
  }
}

// Gives a card's node class its rich-text fields, kept in slots. `fields` is
// the one place a card says what its fields are.
//
// `node.<name>` and the saved JSON are the field's HTML, as they are in the
// base class, so everything that reads a card (the renderer, a stored post)
// sees no difference.
//
// A field the node holds in a nested editor instead (`__<name>Editor`, which
// only the browser editor's subclass sets up) is left to the base class.
export function withCardFieldSlots<Base extends CardClass>(
  BaseNode: Base,
  fields: CardFieldDefinitions,
) {
  const names = Object.keys(fields);

  class CardWithFieldSlots extends BaseNode {
    static cardFields = fields;

    exportJSON() {
      const json = super.exportJSON();
      const hasSlots = names.some((name) => getNestedFieldEditor(this, name) === null);
      return hasSlots ? withoutSerializedSlots(json) : json;
    }

    remove(preserveEmptyParent?: boolean) {
      $moveSelectionOutOfCardFields(this as unknown as LexicalNode);
      super.remove(preserveEmptyParent);
    }

    // The word count reads a slot's text, not its HTML. The base class
    // already reads a nested editor's text.
    getTextContent() {
      // the base class is a Lexical node, which the `any` above hides
      const card = this as unknown as LexicalNode;
      const slotNames = names.filter((name) => $getCardFieldValue(card, name) !== null);
      if (slotNames.length === 0) {
        return super.getTextContent();
      }
      // once a field is a slot the base class finds nothing under its name
      const text = [
        ...slotNames.map((name) => $getCardFieldText(card, name)),
        super.getTextContent().trim(),
      ]
        .filter(Boolean)
        .join('\n');
      return text ? `${text}\n\n` : '';
    }
  }

  // `node.<name>` is the field's HTML. With a nested editor that is the base
  // class's property, which holds the HTML the node was created with.
  for (const name of names) {
    const baseProperty = findPropertyDescriptor(BaseNode.prototype, name);
    Object.defineProperty(CardWithFieldSlots.prototype, name, {
      get() {
        return getNestedFieldEditor(this, name) !== null
          ? baseProperty?.get?.call(this)
          : $getCardFieldHtml(this, name);
      },
      set(html) {
        if (getNestedFieldEditor(this, name) !== null) {
          baseProperty?.set?.call(this, html);
        } else {
          $setCardFieldHtml(this, name, html);
        }
      },
    });
  }

  return CardWithFieldSlots;
}
