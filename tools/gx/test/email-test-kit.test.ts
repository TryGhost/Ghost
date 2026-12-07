import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { findLocalImages, replaceLocalImages } from '../lib/email-test-kit/kit.ts';
import {
  COVERAGE_THEMES,
  DEFAULT_SETTINGS,
  PUBLIC_IMAGES,
  themeSettings,
} from '../lib/email-test-kit/themes.ts';

// Newsletter columns that aren't part of how the email looks.
const NOT_DESIGN = new Set([
  'id',
  'uuid',
  'name',
  'description',
  'slug',
  'sender_name',
  'sender_email',
  'sender_reply_to',
  'status',
  'visibility',
  'subscribe_on_signup',
  'sort_order',
  'created_at',
  'updated_at',
]);

type Column = {
  type: string;
  defaultTo?: string | boolean | number;
  validations?: { isIn?: string[][] };
};

// Core's schema is TypeScript with extensionless imports, so load it through tsx.
function newsletterColumns(): Record<string, Column> {
  const schema = fileURLToPath(
    new URL('../../../ghost/core/server/data/schema/schema.ts', import.meta.url),
  );
  const result = spawnSync(
    process.execPath,
    [
      '--import',
      import.meta.resolve('tsx'),
      '--input-type=module',
      '-e',
      // Core is CommonJS, so the default export arrives wrapped once more.
      `const loaded = await import(${JSON.stringify(schema)});
       const schema = loaded.default.default ?? loaded.default;
       process.stdout.write(JSON.stringify(schema.newsletters));`,
    ],
    { encoding: 'utf8' },
  );
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

test('the email test kit covers every newsletter design setting and value', () => {
  const columns = Object.entries(newsletterColumns()).filter(([key]) => !NOT_DESIGN.has(key));

  // A fresh newsletter's settings match the schema, so the default theme is truly default
  // and a new design setting can't be left out of the kit.
  assert.deepEqual(
    Object.fromEntries(columns.map(([key, column]) => [key, column.defaultTo ?? null])),
    DEFAULT_SETTINGS,
  );

  const used = new Map<string, Set<unknown>>();
  // The current-default theme takes its settings from the site, so it doesn't count.
  for (const theme of COVERAGE_THEMES) {
    for (const [key, value] of Object.entries(themeSettings(theme))) {
      used.set(key, (used.get(key) ?? new Set()).add(value));
    }
  }
  const missing = [];
  for (const [key, column] of columns) {
    const allowed =
      column.type === 'boolean' ? [true, false] : (column.validations?.isIn?.[0] ?? []);
    for (const value of allowed) {
      if (!used.get(key)?.has(value)) {
        missing.push(`${key}: ${String(value)}`);
      }
    }
  }
  assert.deepEqual(missing, [], 'No theme uses these newsletter setting values');
});

test('the email test kit swaps local images for public ones and keeps links', () => {
  const site = 'http://localhost:2368/';
  const html = [
    '<td class="site-icon"><a href="http://localhost:2368/"><img src="http://localhost:2368/content/images/icon.png" width="48"></a></td>',
    '<img class="latest-post-img" src="http://127.0.0.1:2368/content/images/a.jpg" srcset="http://localhost:2368/a.jpg 1x, http://localhost:2368/b.jpg 2x">',
    '<td background="http://localhost:2368/content/images/bg.jpg" style="background-image: url(\'http://localhost:2368/bg.jpg\')"></td>',
    '<img src="https://images.unsplash.com/photo.jpg?w=1&amp;h=2">',
  ].join('\n');

  const result = replaceLocalImages(html, site);

  assert.deepEqual(findLocalImages(html, site).length, 6);
  assert.deepEqual(findLocalImages(result, site), []);
  assert.match(result, new RegExp(`src="${PUBLIC_IMAGES.siteIcon}"`));
  assert.match(result, /<a href="http:\/\/localhost:2368\/">/);
  assert.match(result, /src="https:\/\/images\.unsplash\.com\/photo\.jpg\?w=1&amp;h=2"/);
  assert.match(
    result,
    new RegExp(`srcset="${PUBLIC_IMAGES.thumbnail} 1x, ${PUBLIC_IMAGES.thumbnail} 2x"`),
  );
});
