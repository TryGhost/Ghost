import { assertTransform, createEditor } from './utils.js';
import { registerDefaultTransforms } from '../src/index.js';

describe('Default transforms', function () {
  it('registerDefaultTransforms() registers all transforms', function () {
    const editor = createEditor();

    // "invalid" editor state that should be transformed
    const before = {
      root: {
        children: [
          // nested paragraphs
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
              {
                children: [
                  {
                    detail: 0,
                    format: 0,
                    mode: 'normal',
                    style: '',
                    text: 'Nested',
                    type: 'extended-text',
                    version: 1,
                  },
                ],
                direction: 'ltr',
                format: '',
                indent: 0,
                textStyle: '',
                type: 'paragraph',
                version: 1,
              },
            ],
            direction: 'ltr',
            format: '',
            indent: 0,
            textStyle: '',
            type: 'paragraph',
            version: 1,
          },

          // adjacent lists
          {
            children: [
              {
                children: [
                  {
                    detail: 0,
                    format: 0,
                    mode: 'normal',
                    style: '',
                    text: 'one',
                    type: 'extended-text',
                    version: 1,
                  },
                ],
                direction: 'ltr',
                format: '',
                indent: 0,
                type: 'listitem',
                version: 1,
                value: 1,
              },
            ],
            direction: 'ltr',
            format: '',
            indent: 0,
            type: 'list',
            version: 1,
            listType: 'bullet',
            start: 1,
            tag: 'ul',
          },
          {
            children: [
              {
                children: [
                  {
                    detail: 0,
                    format: 0,
                    mode: 'normal',
                    style: '',
                    text: 'two',
                    type: 'extended-text',
                    version: 1,
                  },
                ],
                direction: 'ltr',
                format: '',
                indent: 0,
                type: 'listitem',
                version: 1,
                value: 1,
              },
            ],
            direction: 'ltr',
            format: '',
            indent: 0,
            type: 'list',
            version: 1,
            listType: 'bullet',
            start: 1,
            tag: 'ul',
          },

          // heading with center alignment
          {
            children: [
              {
                detail: 0,
                format: 0,
                mode: 'normal',
                style: '',
                text: 'Aligned header',
                type: 'extended-text',
                version: 1,
              },
            ],
            direction: 'ltr',
            format: 'center',
            indent: 0,
            type: 'heading',
            version: 1,
            tag: 'h1',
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
          // de-nested paragraphs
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
            direction: null,
            format: '',
            indent: 0,
            textFormat: 0,
            textStyle: '',
            type: 'paragraph',
            version: 1,
          },
          {
            children: [
              {
                detail: 0,
                format: 0,
                mode: 'normal',
                style: '',
                text: 'Nested',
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

          // adjacent lists merged
          {
            children: [
              {
                checked: undefined,
                children: [
                  {
                    detail: 0,
                    format: 0,
                    mode: 'normal',
                    style: '',
                    text: 'one',
                    type: 'extended-text',
                    version: 1,
                  },
                ],
                direction: 'ltr',
                format: '',
                indent: 0,
                type: 'listitem',
                version: 1,
                value: 1,
              },
              {
                checked: undefined,
                children: [
                  {
                    detail: 0,
                    format: 0,
                    mode: 'normal',
                    style: '',
                    text: 'two',
                    type: 'extended-text',
                    version: 1,
                  },
                ],
                direction: 'ltr',
                format: '',
                indent: 0,
                type: 'listitem',
                version: 1,
                value: 2,
              },
            ],
            direction: 'ltr',
            format: '',
            indent: 0,
            type: 'list',
            version: 1,
            listType: 'bullet',
            start: 1,
            tag: 'ul',
          },

          // heading with alignment format reset
          {
            children: [
              {
                detail: 0,
                format: 0,
                mode: 'normal',
                style: '',
                text: 'Aligned header',
                type: 'extended-text',
                version: 1,
              },
            ],
            direction: 'ltr',
            format: '',
            indent: 0,
            // Lexical 0.49 loads a stored `heading` as Lexical's own HeadingNode,
            // without the registered replacement; 0.50 applies it again
            // (facebook/lexical#9061), and this goes back to `extended-heading`
            type: 'heading',
            version: 1,
            tag: 'h1',
          },
        ],
        direction: 'ltr',
        format: '',
        indent: 0,
        type: 'root',
        version: 1,
      },
    };

    assertTransform(editor, registerDefaultTransforms, before, after);
  });

  describe('quotes', function () {
    const text = (value: string) => ({
      detail: 0,
      format: 0,
      mode: 'normal',
      style: '',
      text: value,
      type: 'extended-text',
      version: 1,
    });

    const element = (type: string, children: object[], extra: object = {}) => ({
      children,
      direction: null,
      format: '',
      indent: 0,
      type,
      version: 1,
      ...extra,
    });

    const root = (children: object[]) => ({ root: element('root', children) });

    it('strips quote text-align', function () {
      const before = root([element('extended-quote', [text('Quote')], { format: 'center' })]);
      const after = root([element('extended-quote', [text('Quote')])]);

      assertTransform(createEditor(), registerDefaultTransforms, before, after);
    });

    it('pulls headings out of quotes', function () {
      const before = root([
        element('extended-quote', [
          text('Quote'),
          element('extended-heading', [text('Heading')], { tag: 'h2' }),
        ]),
      ]);
      const after = root([
        element('extended-quote', [text('Quote')]),
        element('extended-heading', [text('Heading')], { tag: 'h2' }),
      ]);

      assertTransform(createEditor(), registerDefaultTransforms, before, after);
    });

    it('pulls quotes out of headings', function () {
      const before = root([
        element('extended-heading', [text('Heading'), element('extended-quote', [text('Quote')])], {
          tag: 'h2',
        }),
      ]);
      const after = root([
        element('extended-heading', [text('Heading')], { tag: 'h2' }),
        element('extended-quote', [text('Quote')]),
      ]);

      assertTransform(createEditor(), registerDefaultTransforms, before, after);
    });
  });
});
