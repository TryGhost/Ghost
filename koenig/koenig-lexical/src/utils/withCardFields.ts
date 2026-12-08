import {$getActiveCardFieldMode, getNestedFieldEditor} from './card-fields';
import {cleanBasicHtml} from '@tryghost/kg-clean-basic-html';
import {generateNestedEditorHtml, populateNestedEditor, setupNestedEditor} from './nested-editors';
import {withCardFieldSlots} from '@tryghost/kg-card-fields';
import type {CardFieldDefinitions} from './card-fields';

// A base card class from kg-default-nodes. Those classes take their properties
// from a map at runtime, so there is no narrower type to give one here.
type CardClass = new (...args: any[]) => any;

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
//
// withCardFieldSlots, which the server uses as well, is the slot kind. This
// adds the nested-editor kind on top of it.
export function withCardFields<Base extends CardClass>(BaseNode: Base, fields: CardFieldDefinitions) {
    const names = Object.keys(fields);

    class CardWithFields extends withCardFieldSlots(BaseNode, fields) {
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

            for (const name of names) {
                const nestedEditor = getNestedFieldEditor(this, name);
                if (nestedEditor !== null) {
                    // the node's own property isn't updated as the nested editor changes
                    json[name] = cleanBasicHtml(generateNestedEditorHtml(nestedEditor), fields[name].html);
                }
            }

            return json;
        }
    }

    return CardWithFields;
}
