import {addCreateDocumentOption} from '../../utils/add-create-document-option.js';
import type {ExportDOMOptions} from '../../export-dom.js';
import {sanitizeColor} from '../../utils/sanitize-color.js';
import {html} from '../../utils/tagged-template-fns.js';

interface RenderOptions extends ExportDOMOptions {
    design?: {
        // A newsletter design option: `thin` (default), `dots` or `short`
        dividerStyle?: string;
        dividerColor?: string;
        [key: string]: unknown;
    };
}

// Today's divider colour, used when the design doesn't give one
const DEFAULT_DIVIDER_COLOR = '#e0e7eb';

const DOT_SIZE = 4;
const DOT_GAP = 10;
const SHORT_LINE = {width: 48, thickness: 3};

function horizontalRuleFrontendTemplate() {
    return html`<hr />`;
}

// Styles for a table cell drawn as a solid shape. The inline padding and line height
// override the `.kg-hr-card td` spacing that the email styles give every cell in the card.
function shapeCellStyle({width, height, color, radius}: {width: number; height: number; color?: string; radius?: string}) {
    return [
        `width: ${width}px`,
        `height: ${height}px`,
        'padding: 0',
        color ? `background-color: ${color}` : '',
        radius ? `border-radius: ${radius}` : '',
        'font-size: 0',
        `line-height: ${height}px`,
        'mso-line-height-rule: exactly'
    ].filter(Boolean).join('; ') + ';';
}

function shapeCell({width, height, color, radius}: {width: number; height: number; color?: string; radius?: string}) {
    const bgcolor = color ? ` bgcolor="${color}"` : '';
    return `<td width="${width}" height="${height}"${bgcolor} style="${shapeCellStyle({width, height, color, radius})}"></td>`;
}

// The email styles make every table full width, so the divider's own table gets a fixed
// width to stay the size of its contents and sit in the centre.
function centredTable(className: string, width: number, cells: string) {
    return html`
        <table class="${className}" role="presentation" align="center" width="${width}" border="0" cellpadding="0" cellspacing="0" style="width: ${width}px; margin: 0 auto;">
            <tbody>
                <tr>
                    ${cells}
                </tr>
            </tbody>
        </table>
    `;
}

// Three round dots, centred. Outlook on Windows ignores border-radius and shows small squares.
function dotsTemplate(color: string) {
    const dot = shapeCell({width: DOT_SIZE, height: DOT_SIZE, color, radius: '50%'});
    const gap = shapeCell({width: DOT_GAP, height: DOT_SIZE});

    return centredTable('kg-hr-dots', (DOT_SIZE * 3) + (DOT_GAP * 2), `${dot}${gap}${dot}${gap}${dot}`);
}

// A short thick line with rounded ends, centred. Outlook on Windows shows square ends.
function shortTemplate(color: string) {
    const line = shapeCell({width: SHORT_LINE.width, height: SHORT_LINE.thickness, color, radius: `${SHORT_LINE.thickness}px`});

    return centredTable('kg-hr-short', SHORT_LINE.width, line);
}

function thinTemplate() {
    return html`
        <table class="kg-hr" role="presentation" border="0" cellpadding="0" cellspacing="0">
            <tbody>
                <tr>
                    <td>&nbsp;</td>
                </tr>
            </tbody>
        </table>
    `;
}

function horizontalRuleEmailTemplate(options: RenderOptions) {
    const dividerStyle = options.design?.dividerStyle;
    const color = sanitizeColor(options.design?.dividerColor, DEFAULT_DIVIDER_COLOR);

    let divider;
    if (dividerStyle === 'dots') {
        divider = dotsTemplate(color);
    } else if (dividerStyle === 'short') {
        divider = shortTemplate(color);
    } else {
        divider = thinTemplate();
    }

    // Outlook doesn't support HR tags so we need to use a table with colored borders
    // Outer table sets spacing using padding for Outlook compatibility, inner table draws the divider.

    // HR is kept for html-to-plaintext conversion but not shown. Must be inside the table so we can use
    // sibling selectors to adjust spacing between headings and hr cards.
    return html`
        <table class="kg-card kg-hr-card" role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0">
            <tbody>
                <tr>
                    <td>
                        <!--[if !mso]><!-- -->
                        <hr style="display: none;" />
                        <!--<![endif]-->
                        ${divider}
                    </td>
                </tr>
            </tbody>
        </table>
    `;
}

export function renderHorizontalRuleNode(_: unknown, options: RenderOptions = {}) {
    addCreateDocumentOption(options);
    const document = options.createDocument!();

    let renderedHtml;
    if (options.target === 'email') {
        renderedHtml = horizontalRuleEmailTemplate(options);
    } else {
        renderedHtml = horizontalRuleFrontendTemplate();
    }

    const element = document.createElement('div');
    element.innerHTML = renderedHtml;
    return {element, type: 'inner' as const};
}
