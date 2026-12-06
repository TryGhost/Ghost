import {createNestedEditor, generateNestedEditorHtml, populateNestedEditor} from '../../../src/utils/nested-editors';

function htmlFor(html: string) {
    const node: Record<string, unknown> = {__editor: createNestedEditor()};
    populateNestedEditor(node, '__editor', html);
    return generateNestedEditorHtml(node.__editor as ReturnType<typeof createNestedEditor>);
}

describe('generateNestedEditorHtml', function () {
    it('saves right-to-left text with dir="rtl"', function () {
        expect(htmlFor('<p>مرحبا بالعالم</p>')).toEqual('<p dir="rtl"><span style="white-space: pre-wrap;">مرحبا بالعالم</span></p>');
    });

    it('saves left-to-right text with dir="ltr"', function () {
        expect(htmlFor('<p>Hello world</p>')).toEqual('<p dir="ltr"><span style="white-space: pre-wrap;">Hello world</span></p>');
    });

    it('takes each block\'s direction from its first strong character', function () {
        expect(htmlFor('<p>123 שלום world</p><p>Hello עולם</p>')).toEqual(
            '<p dir="rtl"><span style="white-space: pre-wrap;">123 שלום world</span></p>' +
            '<p dir="ltr"><span style="white-space: pre-wrap;">Hello עולם</span></p>'
        );
    });

    // The browser lays out the editor's blocks with dir="auto", which skips
    // emoji and symbols to find the first letter, so the saved direction does too
    it('skips emoji and symbols before the first letter, as dir="auto" does', function () {
        expect(htmlFor('<p>🎉 שלום</p><p>❤️ مرحبا</p>')).toEqual(
            '<p dir="rtl"><span style="white-space: pre-wrap;">🎉 שלום</span></p>' +
            '<p dir="rtl"><span style="white-space: pre-wrap;">❤️ مرحبا</span></p>'
        );
    });

    it('leaves blocks without letters without a direction', function () {
        expect(htmlFor('<p>123</p>')).toEqual('<p><span style="white-space: pre-wrap;">123</span></p>');
        expect(htmlFor('<p>🎉 123</p>')).toEqual('<p><span style="white-space: pre-wrap;">🎉 123</span></p>');
    });

    it('keeps a direction the block already has', function () {
        expect(htmlFor('<p dir="rtl">Hello</p>')).toEqual('<p dir="rtl"><span style="white-space: pre-wrap;">Hello</span></p>');
    });

    // The editor marks the line breaks it adds to keep empty blocks selectable,
    // and from Lexical 0.50 HTML export adds one after a block's trailing line
    // break, all with data-lexical-managed-linebreak; saved HTML must not carry
    // the attribute
    it('saves line breaks and empty paragraphs as plain <br>s', function () {
        expect(htmlFor('<p>One<br>Two</p><p><br></p><p>Three</p>')).toEqual(
            '<p dir="ltr"><span style="white-space: pre-wrap;">One</span><br><span style="white-space: pre-wrap;">Two</span></p>' +
            '<p><br></p>' +
            '<p dir="ltr"><span style="white-space: pre-wrap;">Three</span></p>'
        );
    });

    // A <br> that ends a block doesn't render, so Lexical exports a second one
    // after a trailing line break, and its HTML import drops the last <br> again
    it('saves a trailing line break with the <br> that makes it render', function () {
        expect(htmlFor('<p>One<br><br></p>')).toEqual(
            '<p dir="ltr"><span style="white-space: pre-wrap;">One</span><br><br></p>'
        );
        expect(htmlFor('<p>One<br><br></p>')).toEqual(htmlFor(htmlFor('<p>One<br><br></p>')));
    });

    // Lexical reads text-transform into case formats that Koenig's editors
    // can't show or remove, and its HTML export writes them back out, so a
    // pasted case format would change how the site shows the card's text
    it('saves pasted text without a text-transform the editor can\'t show', function () {
        expect(htmlFor('<p><strong style="text-transform: uppercase">Bold upper</strong> and <span style="text-transform: capitalize">plain</span></p>')).toEqual(
            '<p dir="ltr"><b><strong style="white-space: pre-wrap;">Bold upper</strong></b><span style="white-space: pre-wrap;"> and plain</span></p>'
        );
    });
});
