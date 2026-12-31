import assert from 'node:assert/strict';
import {collapseWhitespace, prettifyHTML} from './prettify-html.js';

/**
 * Prettier wraps tags and style attributes differently at different nesting
 * depths, so a fragment is compared with tag and CSS formatting removed.
 */
function normalizeFormatting(html: string): string {
    return collapseWhitespace(html)
        .replace(/\s+(\/?>)/g, '$1')
        .replace(/style="([^"]*)"/g, (_match, css: string) => {
            const declarations = css.split(';').map(declaration => declaration.trim().replace(/\s*:\s*/, ':')).filter(Boolean);
            return `style="${declarations.join(';')}"`;
        });
}

export async function assertPrettifiedIncludes(actual: string, expected: string): Promise<void> {
    const actualPrettified = await prettifyHTML(actual);
    const expectedPrettified = await prettifyHTML(expected);

    const normalizedActual = normalizeFormatting(actualPrettified);
    const normalizedExpected = normalizeFormatting(expectedPrettified);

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
