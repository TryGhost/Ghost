import BASIC_NODES from '../../src/nodes/BasicNodes';
import {$createEmailNode, EmailNode} from '../../src/nodes/EmailNode';
import {$createHeaderNode, HeaderNode} from '../../src/nodes/HeaderNode';
import {$createMissingCardFields, $getCardFieldValue, $getSelectedCardField, CardFieldSlotsExtension, getCardFieldHiddenFormats, getCardFieldMode, getNestedFieldEditor} from '../../src/utils/card-fields';
import {$createParagraphNode, $createTextNode, $getRoot, $getSelection, $isNodeSelection, $isRangeSelection, defineExtension} from 'lexical';
import {buildEditorFromExtensions} from '@lexical/extension';
import {registerCardFieldBehaviours} from '../../src/plugins/CardFieldPlugin';

// What a card's field definition can say beyond its nodes: the content a new
// card starts with, the toolbar buttons it hides, and its behaviours. Each
// holds for a field in a nested editor and for a field in a slot.

const nodes = [...BASIC_NODES, EmailNode, HeaderNode];

function buildEditor(name: string, {slots}: {slots: boolean}) {
    return buildEditorFromExtensions(defineExtension({
        name,
        nodes,
        dependencies: slots ? [CardFieldSlotsExtension] : []
    }));
}

function insert(editor, $createCard) {
    editor.update(() => {
        const card = $createCard();
        $getRoot().append(card);
        // CardFieldPlugin does this in a mounted editor
        if (getCardFieldMode(editor) === 'slots') {
            $createMissingCardFields(card);
        }
    }, {discrete: true});
}

const savedCard = editor => editor.getEditorState().toJSON().root.children.at(-1);
const plain = (html: string) => html.replace(/ dir="\w+"| style="white-space: pre-wrap;"| spellcheck="false"/g, '');

describe('Card field definitions', function () {
    for (const slots of [false, true]) {
        describe(slots ? 'fields in slots' : 'fields in nested editors', function () {
            it('a card created without content for a field starts with the field\'s default', function () {
                const editor = buildEditor('default', {slots});
                insert(editor, () => $createEmailNode({}));

                expect(plain(savedCard(editor).html)).toBe('<p><span>Hey </span><code><span>{first_name, "there"}</span></code><span>,</span></p>');
            });

            it('a card created with content for a field keeps it', function () {
                const editor = buildEditor('given', {slots});
                insert(editor, () => $createEmailNode({html: '<p>Hello</p>'}));

                expect(plain(savedCard(editor).html)).toBe('<p><span>Hello</span></p>');
            });

            it('a card decides which toolbar buttons its field hides', function () {
                const editor = buildEditor('formats', {slots});
                insert(editor, () => $createHeaderNode({version: 2, header: 'Two'}));
                expect(editor.getEditorState().read(() => getCardFieldHiddenFormats($getRoot().getLastChild(), 'header'))).toEqual(['bold']);
                expect(editor.getEditorState().read(() => getCardFieldHiddenFormats($getRoot().getLastChild(), 'subheader'))).toEqual([]);

                insert(editor, () => $createHeaderNode({version: 1, header: 'One'}));
                expect(editor.getEditorState().read(() => getCardFieldHiddenFormats($getRoot().getLastChild(), 'header'))).toEqual([]);
            });
        });
    }

    it('a behaviour registered on the main editor acts in the fields that declare it and nowhere else', function () {
        const editor = buildEditor('behaviour', {slots: true});
        // as CardFieldPlugin does in a mounted editor: once for the editor
        const unregister = registerCardFieldBehaviours(editor);
        insert(editor, () => $createEmailNode({html: '<p>Hello</p>'}));
        editor.update(() => {
            $getRoot().append($createParagraphNode().append($createTextNode('Body {first_name}')));
            const email = $getRoot().getChildren().find(node => node instanceof EmailNode);
            $getCardFieldValue(email, 'html').getFirstChildOrThrow().append($createTextNode(' {last_name}'));
        }, {discrete: true});
        unregister();

        const saved = editor.getEditorState().toJSON().root.children;
        const email = saved.find(node => node.type === 'email');
        const body = saved.at(-1);
        expect(plain(email.html)).toBe('<p><span>Hello </span><code><span>{last_name}</span></code></p>');
        expect(body.children.map(child => [child.text, child.format])).toEqual([['Body {first_name}', 0]]);
    });

    it('a card removed while the caret is in one of its slots is removed, and the caret moves out', function () {
        const editor = buildEditor('remove-slots', {slots: true});
        editor.update(() => {
            $getRoot().append($createParagraphNode().append($createTextNode('Before')));
        }, {discrete: true});
        insert(editor, () => $createEmailNode({html: '<p>Hello</p>'}));
        editor.update(() => {
            $getCardFieldValue($getRoot().getLastChildOrThrow(), 'html').selectEnd();
        }, {discrete: true});
        expect(editor.getEditorState().read(() => $getSelectedCardField()?.name)).toBe('html');

        editor.update(() => {
            $getRoot().getLastChildOrThrow().remove();
        }, {discrete: true});

        expect(editor.getEditorState().read(() => $getRoot().getChildren().map(node => node.getType()))).not.toContain('email');
        expect(editor.getEditorState().read(() => $getSelectedCardField())).toBeNull();
    });

    it('removing a card with nested editors leaves the selection alone', function () {
        const editor = buildEditor('remove-nested', {slots: false});
        editor.update(() => {
            $getRoot().append($createParagraphNode().append($createTextNode('Before')));
        }, {discrete: true});
        insert(editor, () => $createEmailNode({html: '<p>Hello</p>'}));
        editor.update(() => {
            $getRoot().getChildren().find(node => node.getTextContent() === 'Before').selectEnd();
        }, {discrete: true});
        expect(editor.getEditorState().read(() => getNestedFieldEditor($getRoot().getLastChildOrThrow(), 'html'))).not.toBeNull();

        editor.update(() => {
            $getRoot().getLastChildOrThrow().remove();
        }, {discrete: true});

        const selection = editor.getEditorState().read(() => $getSelection());
        expect($isRangeSelection(selection)).toBe(true);
        expect($isNodeSelection(selection)).toBe(false);
        expect(editor.getEditorState().read(() => $getRoot().getTextContent().trim())).toBe('Before');
    });
});
