import DEFAULT_NODES from '../../src/nodes/DefaultNodes';
import {$getRoot, $parseSerializedNode, type Klass, type LexicalNode} from 'lexical';
import {createHeadlessEditor} from '@lexical/headless';

const visibility = {
    web: {nonMember: false, memberSegment: 'status:free'},
    email: {memberSegment: 'status:free'}
};

type CardClass = Klass<LexicalNode> & {getPropertyDefaults: () => Record<string, unknown>};

const cardsWithVisibility = DEFAULT_NODES.filter((node): node is CardClass => {
    return typeof node === 'function' && 'getPropertyDefaults' in node && 'visibility' in (node as CardClass).getPropertyDefaults();
});

// Lexical gives a node class that declares its own getType, but not its own
// clone or importJSON, versions of both that drop Koenig's card properties
describe('Card nodes', function () {
    it('has cards with visibility to check', function () {
        expect(cardsWithVisibility.length).toBeGreaterThan(5);
    });

    for (const klass of cardsWithVisibility) {
        it(`${klass.getType()} keeps its properties through importJSON and clone`, function () {
            const editor = createHeadlessEditor({nodes: DEFAULT_NODES, onError: (error) => {
                throw error;
            }});

            editor.update(() => {
                $getRoot().clear().append($parseSerializedNode({type: klass.getType(), version: 1, visibility} as never));
            }, {discrete: true});
            expect(editor.getEditorState().toJSON().root.children[0]).toMatchObject({visibility});

            editor.update(() => {
                $getRoot().getFirstChildOrThrow().getWritable();
            }, {discrete: true});
            expect(editor.getEditorState().toJSON().root.children[0]).toMatchObject({visibility});
        });
    }
});
