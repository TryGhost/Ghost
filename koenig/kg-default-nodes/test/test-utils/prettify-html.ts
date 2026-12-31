import Prettier from 'prettier';

// Whitespace inside these elements is significant, so it is left as written.
const PRESERVED_ELEMENTS = /(<(pre|textarea|script|style)\b[\s\S]*?<\/\2>)/i;

/**
 * Collapses layout whitespace so renderer comparisons ignore indentation,
 * blank lines and whitespace between tags.
 */
export function collapseWhitespace(html: string): string {
    return html
        .split(PRESERVED_ELEMENTS)
        .map((part, index) => {
            // split() with two capture groups yields [text, element, tagName, text, ...].
            if (index % 3 !== 0) {
                return index % 3 === 1 ? part : '';
            }
            return part.replace(/\s+/g, ' ').replace(/> </g, '><');
        })
        .join('')
        .trim();
}

export async function prettifyHTML(html: string): Promise<string> {
    // Renderer comparisons ignore layout whitespace around inline elements.
    return Prettier.format(collapseWhitespace(html), {parser: 'html', htmlWhitespaceSensitivity: 'ignore'});
}
