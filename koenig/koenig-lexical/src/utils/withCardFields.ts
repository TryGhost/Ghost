import {
    $getActiveCardFieldMode,
    $getCardFieldHtml,
    $getCardFieldText,
    $getCardFieldValue,
    $moveSelectionOutOfCardFields,
    $setCardFieldHtml,
    getNestedFieldEditor,
    withoutSerializedSlots
} from './card-fields';
import {cleanBasicHtml} from '@tryghost/kg-clean-basic-html';
import {generateNestedEditorHtml, populateNestedEditor, setupNestedEditor} from './nested-editors';
import type {CardFieldDefinitions} from './card-fields';
import type {LexicalNode} from 'lexical';

// A base card class from kg-default-nodes. Those classes take their properties
// from a map at runtime, so there is no narrower type to give one here.
type CardClass = new (...args: any[]) => any;

function findPropertyDescriptor(prototype: object | null, name: string): PropertyDescriptor | undefined {
    for (let object = prototype; object !== null; object = Object.getPrototypeOf(object)) {
        const descriptor = Object.getOwnPropertyDescriptor(object, name);
        if (descriptor) {
            return descriptor;
        }
    }
}

// Gives a card's node class its rich-text fields. `fields` is the one place a
// card says what its fields are; the class this returns does everything else,
// for both places a field's content can be kept (see card-fields.ts).
//
// Each node keeps its fields where the editor it was created in keeps them. A
// node with nested editors holds them as `__<name>Editor`, and that is how the
// rest of this class tells the two kinds apart, so nothing has to ask the
// editor again and a node can't change kind once it exists.
//
// `node.<name>` and the saved JSON are the field's HTML in both kinds.
export function withCardFields<Base extends CardClass>(BaseNode: Base, fields: CardFieldDefinitions) {
    const names = Object.keys(fields);

    class CardWithFields extends BaseNode {
        static cardFields = fields;

        constructor(...args: any[]) {
            super(...args);
            const [dataset = {}, key] = args;

            // A clone is the kind of node it was cloned from: `getDataset`
            // hands the nested editors on, and a node with slots has none. A
            // new node asks the editor it is being created in.
            const isClone = key !== undefined;
            const hasNestedEditors = names.some(name => dataset[`${name}Editor`]);
            if (!hasNestedEditors && (isClone || $getActiveCardFieldMode() === 'slots')) {
                return;
            }

            for (const name of names) {
                const editorProperty = `__${name}Editor`;
                setupNestedEditor(this, editorProperty, {editor: dataset[`${name}Editor`], nodes: fields[name].nodes});

                // a new node's nested editors start with the HTML it was given
                const html = dataset[name] || fields[name].defaultHtml;
                if (!dataset[`${name}Editor`] && html) {
                    populateNestedEditor(this, editorProperty, `${html}`);
                }
            }
        }

        getDataset() {
            const dataset = super.getDataset();

            // nested editors are client-side data that a clone has to keep
            const self = this.getLatest();
            for (const name of names) {
                if (getNestedFieldEditor(self, name) !== null) {
                    dataset[`${name}Editor`] = self[`__${name}Editor`];
                    dataset[`${name}EditorInitialState`] = self[`__${name}EditorInitialState`];
                }
            }

            return dataset;
        }

        exportJSON() {
            const json = super.exportJSON();
            let hasSlots = false;

            for (const name of names) {
                const nestedEditor = getNestedFieldEditor(this, name);
                if (nestedEditor !== null) {
                    // the node's own property isn't updated as the nested editor changes
                    json[name] = cleanBasicHtml(generateNestedEditorHtml(nestedEditor), fields[name].html);
                } else {
                    hasSlots = true;
                }
            }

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
            const slotNames = names.filter(name => $getCardFieldValue(card, name) !== null);
            if (slotNames.length === 0) {
                return super.getTextContent();
            }
            // once a field is a slot the base class finds nothing under its name
            const text = [...slotNames.map(name => $getCardFieldText(card, name)), super.getTextContent().trim()].filter(Boolean).join('\n');
            return text ? `${text}\n\n` : '';
        }
    }

    // `node.<name>` is the field's HTML. With a nested editor that is the base
    // class's property, which holds the HTML the node was created with.
    for (const name of names) {
        const baseProperty = findPropertyDescriptor(BaseNode.prototype, name);
        Object.defineProperty(CardWithFields.prototype, name, {
            get() {
                return getNestedFieldEditor(this, name) !== null ? baseProperty?.get?.call(this) : $getCardFieldHtml(this, name);
            },
            set(html) {
                if (getNestedFieldEditor(this, name) !== null) {
                    baseProperty?.set?.call(this, html);
                } else {
                    $setCardFieldHtml(this, name, html);
                }
            }
        });
    }

    return CardWithFields;
}
