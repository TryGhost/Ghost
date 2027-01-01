import BASIC_NODES from '../../src/nodes/BasicNodes';
import {$createMissingCardFields, $getCardFieldValue, $setCardFieldContent, $setCardFieldHtml, CardFieldSlotsExtension, getCardFieldMode, getNestedFieldEditor, isCardFieldElement} from '../../src/utils/card-fields';
import {$createToggleNode, ToggleNode} from '../../src/nodes/ToggleNode';
import {$getRoot, $getSlotNames, defineExtension} from 'lexical';
import {$isImageNode, ImageNode} from '../../src/nodes/ImageNode';
import {CalloutNode} from '../../src/nodes/CalloutNode';
import {CodeBlockNode} from '../../src/nodes/CodeBlockNode';
import {buildEditorFromExtensions} from '@lexical/extension';
import {createHeadlessEditor} from '@lexical/headless';

// A card's node keeps its fields where the editor it is created in keeps
// them. These tests build editors of both kinds side by side, as Ghost Admin
// does with its hidden second editor, to show the choice belongs to each
// editor and not to the page.

const nodes = [...BASIC_NODES, CalloutNode, ToggleNode];

function buildEditor(name: string, {slots}: {slots: boolean}) {
    return buildEditorFromExtensions(defineExtension({
        name,
        nodes,
        dependencies: slots ? [CardFieldSlotsExtension] : []
    }));
}

const dataset = {
    heading: '<span style="white-space: pre-wrap;">Heading</span>',
    content: '<p dir="ltr"><span style="white-space: pre-wrap;">One</span></p><ul dir="ltr"><li value="1"><span style="white-space: pre-wrap;">Item</span></li></ul>'
};

function insertToggle(editor) {
    editor.update(() => {
        const toggle = $createToggleNode(dataset);
        $getRoot().append(toggle);
        // CardFieldPlugin does this in a mounted editor
        if (getCardFieldMode(editor) === 'slots') {
            $createMissingCardFields(toggle);
        }
    }, {discrete: true});
}

const readToggle = (editor, fn) => editor.getEditorState().read(() => fn($getRoot().getLastChild()));
const savedToggle = editor => editor.getEditorState().toJSON().root.children.at(-1);

describe('Card field modes', function () {
    it('an editor built without the slots extension keeps fields in nested editors', function () {
        expect(getCardFieldMode(buildEditor('nested', {slots: false}))).toBe('nested');
        expect(getCardFieldMode(createHeadlessEditor({nodes}))).toBe('nested');
        expect(getCardFieldMode(buildEditor('slots', {slots: true}))).toBe('slots');
    });

    it('two editors of different kinds each keep fields their own way, whichever was used last', function () {
        const nested = buildEditor('nested', {slots: false});
        const slots = buildEditor('slots', {slots: true});

        // interleaved, so a kind remembered outside the editors would show
        insertToggle(slots);
        insertToggle(nested);
        insertToggle(slots);
        insertToggle(nested);

        for (const name of ['heading', 'content']) {
            expect(readToggle(nested, toggle => getNestedFieldEditor(toggle, name))).not.toBeNull();
            expect(readToggle(nested, toggle => $getCardFieldValue(toggle, name))).toBeNull();
            expect(readToggle(slots, toggle => getNestedFieldEditor(toggle, name))).toBeNull();
            expect(readToggle(slots, toggle => $getCardFieldValue(toggle, name))).not.toBeNull();
        }
    });

    it('both kinds save the same JSON, with no trace of the kind', function () {
        const nested = buildEditor('nested', {slots: false});
        const slots = buildEditor('slots', {slots: true});
        insertToggle(nested);
        insertToggle(slots);

        expect(savedToggle(nested)).toEqual({type: 'toggle', version: 1, ...dataset, visibility: expect.any(Object)});
        expect(JSON.parse(JSON.stringify(savedToggle(slots)))).toEqual(JSON.parse(JSON.stringify(savedToggle(nested))));
        expect(Object.keys(savedToggle(slots))).toEqual(Object.keys(savedToggle(nested)));
    });

    // The main editor's plugins ask these two before treating a field
    // differently from the body, so they change nothing without slots
    it('an editor that keeps fields in nested editors never has a slot or a slot element', function () {
        const nested = buildEditor('nested', {slots: false});
        insertToggle(nested);

        nested.update(() => {
            const toggle = $getRoot().getLastChild();
            // what the node's own setter would do if it had no nested editor
            $setCardFieldHtml(toggle, 'heading', '<span>Changed</span>');
            expect($getCardFieldValue(toggle, 'heading')).toBeNull();
            expect($getSlotNames(toggle)).toEqual([]);
        }, {discrete: true});

        for (const editor of [nested, buildEditor('slots', {slots: true})]) {
            const root = document.createElement('div');
            root.setAttribute('data-lexical-editor', 'true');
            const container = document.createElement('div');
            container.setAttribute('data-lexical-slot', 'heading');
            document.body.append(root);
            editor.setRootElement(root);
            // after Lexical has emptied the element it was given
            root.append(container);

            expect(isCardFieldElement(editor, container)).toBe(getCardFieldMode(editor) === 'slots');
            root.remove();
        }
    });

    it('a caption is saved as the same HTML by both kinds, and is replaced the same way', function () {
        const captionNodes = [...BASIC_NODES, ImageNode, CodeBlockNode];
        const editors = [false, true].map(slots => buildEditorFromExtensions(defineExtension({
            name: slots ? 'slots' : 'nested',
            nodes: captionNodes,
            dependencies: slots ? [CardFieldSlotsExtension] : []
        })));
        const caption = '<span style="white-space: pre-wrap;">A </span><b><strong style="white-space: pre-wrap;">bold</strong></b><span style="white-space: pre-wrap;"> caption</span>';
        const savedCards = editor => editor.getEditorState().toJSON().root.children.filter(node => node.type !== 'paragraph');

        for (const editor of editors) {
            editor.update(() => {
                const cards = [new ImageNode({src: '/image.png', caption}), new CodeBlockNode({code: 'x', caption: `<p>${caption}</p>`})];
                $getRoot().append(...cards);
                if (getCardFieldMode(editor) === 'slots') {
                    cards.forEach($createMissingCardFields);
                }
            }, {discrete: true});
        }

        const [nested, slots] = editors.map(savedCards);
        // an image saves its caption without the paragraph, the other cards with it
        expect(nested[0].caption).toBe(caption);
        expect(nested[1].caption).toBe(`<p dir="ltr">${caption}</p>`);
        expect(JSON.parse(JSON.stringify(slots))).toEqual(JSON.parse(JSON.stringify(nested)));

        for (const editor of editors) {
            editor.update(() => {
                $setCardFieldContent($getRoot().getChildren().find($isImageNode), 'caption', 'Photo by <a href="https://example.com/">Someone</a>');
            }, {discrete: true});
        }
        const [nestedAfter, slotsAfter] = editors.map(savedCards);
        expect(nestedAfter[0].caption).toContain('<a href="https://example.com/">');
        expect(slotsAfter[0].caption).toBe(nestedAfter[0].caption);
    });

    it('a clone is the kind of node it was cloned from', function () {
        const nested = buildEditor('nested', {slots: false});
        const slots = buildEditor('slots', {slots: true});
        insertToggle(nested);
        insertToggle(slots);
        const nestedHeadingEditor = readToggle(nested, toggle => getNestedFieldEditor(toggle, 'heading'));

        for (const editor of [nested, slots]) {
            editor.update(() => {
                $getRoot().getLastChild().getWritable();
            }, {discrete: true});
        }

        expect(readToggle(nested, toggle => getNestedFieldEditor(toggle, 'heading'))).toBe(nestedHeadingEditor);
        expect(readToggle(slots, toggle => getNestedFieldEditor(toggle, 'heading'))).toBeNull();
        expect(savedToggle(slots).heading).toBe(dataset.heading);
    });
});
