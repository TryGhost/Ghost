import assert from 'node:assert/strict';
import {collapseWhitespace, prettifyHTML} from './prettify-html.js';

/**
 * Splits a style attribute into declarations at semicolons outside CSS strings
 * and parentheses, and drops the spacing Prettier adds around them.
 */
function normalizeStyle(css: string): string {
    // Prettier writes double quotes in a style attribute as &quot;.
    const declarations = css.match(/(?:&quot;[\s\S]*?&quot;|'[^']*'|\([^)]*\)|&(?!quot;)|[^;'(&])+/g) ?? [];
    return declarations
        .map(declaration => declaration.trim().replace(/\s*:\s*/, ':'))
        .filter(Boolean)
        .join(';');
}

/**
 * Prettier wraps tags differently at different nesting depths, and reflows the
 * attributes it formats (class, srcset, sizes and style). Other attribute
 * values are compared exactly as written.
 */
function normalizeTag(tag: string): string {
    return tag
        .replace(/("[^"]*"|'[^']*')|\s+/g, (_whitespace, quoted?: string) => quoted ?? ' ')
        .replace(/\s+(\/?>)$/, '$1')
        .replace(/(\s)(class|srcset|sizes)="([^"]*)"/g, (_match, space: string, name: string, value: string) => `${space}${name}="${value.trim().replace(/\s+/g, ' ')}"`)
        .replace(/(\s)style="([^"]*)"/g, (_match, space: string, css: string) => `${space}style="${normalizeStyle(css)}"`);
}

export async function assertPrettifiedIncludes(actual: string, expected: string): Promise<void> {
    const actualPrettified = await prettifyHTML(actual);
    const expectedPrettified = await prettifyHTML(expected);

    const normalizedActual = collapseWhitespace(actualPrettified, normalizeTag);
    const normalizedExpected = collapseWhitespace(expectedPrettified, normalizeTag);

    const message = [
        'Expected HTML to include substring:',
        '',
        'Received:',
        actualPrettified,
        '',
        'Expected:',
        expectedPrettified
    ].join('\n');

    assert.ok(normalizedActual.includes(normalizedExpected), message);
}
