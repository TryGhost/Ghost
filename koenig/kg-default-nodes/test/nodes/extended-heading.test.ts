import {createHeadlessEditor} from '@lexical/headless';
import {HeadingNode} from '@lexical/rich-text';
import {$getRoot} from 'lexical';
import {ExtendedHeadingNode, extendedHeadingNodeReplacement} from '../../src/index.js';

function loadHeading(type: string, tag: string) {
    const editor = createHeadlessEditor({
        nodes: [HeadingNode, ExtendedHeadingNode, extendedHeadingNodeReplacement],
        onError(e: Error) {
            throw e;
        }
    });

    const editorState = editor.parseEditorState(JSON.stringify({
        root: {
            children: [{children: [], direction: null, format: '', indent: 0, type, tag, version: 1}],
            direction: null,
            format: '',
            indent: 0,
            type: 'root',
            version: 1
        }
    }));

    return editorState.read(() => {
        const heading = $getRoot().getFirstChild();
        return {isExtended: heading instanceof ExtendedHeadingNode, tag: (heading as ExtendedHeadingNode).getTag()};
    });
}

describe('ExtendedHeadingNode', function () {
    describe('importJSON', function () {
        for (const type of ['extended-heading', 'heading']) {
            it(`loads a stored ${type} as an ExtendedHeadingNode with its tag`, function () {
                expect(loadHeading(type, 'h3')).toEqual({isExtended: true, tag: 'h3'});
            });

            it(`loads a stored ${type} with an unknown tag as h2`, function () {
                expect(loadHeading(type, 'heading')).toEqual({isExtended: true, tag: 'h2'});
                expect(loadHeading(type, 'h7')).toEqual({isExtended: true, tag: 'h2'});
            });
        }
    });
});
