import {cleanBasicHtml} from '@tryghost/kg-clean-basic-html';
import {generateNestedEditorHtml, populateNestedEditor, setupNestedEditor} from './nested-editors';
import {getNestedFieldEditor} from './card-fields';
import type {CardFieldDefinitions} from './card-fields';

// A base card class from kg-default-nodes. Those classes take their properties
// from a map at runtime, so there is no narrower type to give one here.
type CardClass = new (...args: any[]) => any;

// Gives a card's node class its rich-text fields. `fields` is the one place a
// card says what its fields are; the class this returns does everything else
// (see card-fields.ts).
//
// A node keeps each field in a nested editor, held as `__<name>Editor`.
// `node.<name>` is the HTML the node was created with, and the saved JSON has
// the field's HTML as it is now.
export function withCardFields<Base extends CardClass>(BaseNode: Base, fields: CardFieldDefinitions) {
    const names = Object.keys(fields);

    return class CardWithFields extends BaseNode {
        static cardFields = fields;

        constructor(...args: any[]) {
            super(...args);
            const [dataset = {}] = args;

            for (const name of names) {
                // a clone is handed its nested editors by `getDataset`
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

            for (const name of names) {
                const nestedEditor = getNestedFieldEditor(this, name);
                if (nestedEditor !== null) {
                    // the node's own property isn't updated as the nested editor changes
                    json[name] = cleanBasicHtml(generateNestedEditorHtml(nestedEditor), fields[name].html);
                }
            }

            return json;
        }
    };
}
