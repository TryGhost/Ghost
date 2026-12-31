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
    let output = '';
    for (const [token, preservedElement] of html.matchAll(TOKENS)) {
        if (preservedElement) {
            output += token;
        } else if (token.length > 1 && token.startsWith('<')) {
            output += formatTag(token);
        } else if (token.trim()) {
            output += token.replace(/\s+/g, ' ');
        }
    }
    return output.trim();
}

export async function prettifyHTML(html: string): Promise<string> {
    // Renderer comparisons ignore layout whitespace around inline elements.
    return Prettier.format(collapseWhitespace(html), {parser: 'html', htmlWhitespaceSensitivity: 'ignore'});
}
