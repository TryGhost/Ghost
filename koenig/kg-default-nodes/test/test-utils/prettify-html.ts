import Prettier from 'prettier';

// A pre, textarea, script or style element (kept as written), a tag, or text.
const TOKENS = /<(pre|textarea|script|style)\b(?:[^>"']|"[^"]*"|'[^']*')*>[\s\S]*?<\/\1\s*>|<(?:[^>"']|"[^"]*"|'[^']*')*>|[^<]+|</gi;

/**
 * Collapses layout whitespace in text so renderer comparisons ignore
 * indentation, blank lines and whitespace between tags. Whitespace inside
 * preserved elements is significant and is left alone; tags are passed to
 * formatTag, which leaves them as written by default.
 */
export function collapseWhitespace(html: string, formatTag: (tag: string) => string = tag => tag): string {
    return html
        .replace(TOKENS, (token, preservedElement?: string) => {
            if (preservedElement) {
                return token;
            }
            if (token.length > 1 && token.startsWith('<')) {
                return formatTag(token);
            }
            return token.trim() ? token.replace(/\s+/g, ' ') : '';
        })
        .trim();
}

export async function prettifyHTML(html: string): Promise<string> {
    // Renderer comparisons ignore layout whitespace around inline elements.
    return Prettier.format(collapseWhitespace(html), {parser: 'html', htmlWhitespaceSensitivity: 'ignore'});
}
