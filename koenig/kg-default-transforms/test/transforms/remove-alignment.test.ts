import { ParagraphNode, TextNode } from 'lexical';
import { registerRemoveAlignmentTransform } from '../../src/index.js';
import { assertTransform, createEditor } from '../utils.js';
import type { LexicalEditor } from 'lexical';
import { HeadingNode } from '@lexical/rich-text';
import { ListItemNode } from '@lexical/list';

describe('Remove element alignment transform', function () {
  it('strips paragraph text-align', function () {
    const before = {
      root: {
        children: [
          {
            children: [
              {
                detail: 0,
                format: 0,
                mode: 'normal',
                style: '',
                text: 'Normal',
                type: 'extended-text',
                version: 1,
              },
            ],
            direction: 'ltr',
            format: 'center',
            indent: 0,
            textStyle: '',
            type: 'paragraph',
            version: 1,
          },
        ],
        direction: 'ltr',
        format: '',
        indent: 0,
        type: 'root',
        version: 1,
      },
    };

    const after = {
      root: {
        children: [
          {
            children: [
              {
                detail: 0,
                format: 0,
                mode: 'normal',
                style: '',
                text: 'Normal',
                type: 'extended-text',
                version: 1,
              },
            ],
            direction: 'ltr',
            format: '',
            indent: 0,
            textFormat: 0,
            textStyle: '',
            type: 'paragraph',
            version: 1,
          },
        ],
        direction: 'ltr',
        format: '',
        indent: 0,
        type: 'root',
        version: 1,
      },
    };

    const registerTransforms = (editor: LexicalEditor) => {
      registerRemoveAlignmentTransform(editor, ParagraphNode);
    };

    const editor = createEditor();

    assertTransform(editor, registerTransforms, before, after);
  });

  it('strips list item text-align', function () {
    const list = (itemFormat: string) => ({
      root: {
        children: [
          {
            children: [
              {
                children: [
                  {
                    detail: 0,
                    format: 0,
                    mode: 'normal',
                    style: '',
                    text: 'Item',
                    type: 'extended-text',
                    version: 1,
                  },
                ],
                direction: 'ltr',
                format: itemFormat,
                indent: 0,
                type: 'listitem',
                version: 1,
                value: 1,
              },
            ],
            direction: 'ltr',
            format: '',
            indent: 0,
            listType: 'bullet',
            start: 1,
            tag: 'ul',
            type: 'list',
            version: 1,
          },
        ],
        direction: 'ltr',
        format: '',
        indent: 0,
        type: 'root',
        version: 1,
      },
    });

    const registerTransforms = (editor: LexicalEditor) => {
      registerRemoveAlignmentTransform(editor, ListItemNode);
    };

    const editor = createEditor();

    assertTransform(editor, registerTransforms, list('left'), list(''));
  });

  it("handles being called for a node that isn't registered in the editor", function () {
    const unchangedState = {
      root: {
        children: [
          {
            children: [
              {
                detail: 0,
                format: 0,
                mode: 'normal',
                style: '',
                text: 'Normal',
                type: 'text',
                version: 1,
              },
            ],
            direction: 'ltr',
            format: 'center',
            indent: 0,
            textFormat: 0,
            textStyle: '',
            type: 'paragraph',
            version: 1,
          },
        ],
        direction: 'ltr',
        format: '',
        indent: 0,
        type: 'root',
        version: 1,
      },
    };

    const registerTransforms = (editor: LexicalEditor) => {
      registerRemoveAlignmentTransform(editor, HeadingNode);
    };

    const editor = createEditor({ nodes: [ParagraphNode, TextNode] });

    assertTransform(editor, registerTransforms, unchangedState, unchangedState);
  });
});
