// Extracts one namespace (set by NAMESPACE) into locales/. i18next-cli finds
// the keys; mergeCatalog decides which existing keys each locale file keeps.
// With CI set, it changes nothing and fails when a file is out of date.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { runExtractor } from 'i18next-cli';
import config from './i18next.config.js';
import { mergeCatalog } from './merge-catalog.ts';

// Invisible characters such as U+200C stay escaped in the locale files so they
// show up in review, as i18next-parser wrote them.
const INVISIBLE = /[\p{Z}\p{Cc}\p{Cf}]/gu;
const escapeInvisible = (chr) =>
  chr < '\x80'
    ? chr
    : Array.from(
        chr.split(''),
        (unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, '0')}`,
      ).join('');

let extractedKeys = new Map();
config.plugins.push({
  name: 'collect-keys',
  onEnd(keys) {
    extractedKeys = keys;
  },
});

(async () => {
  const { results, hasErrors } = await runExtractor(config, { isDryRun: true });

  // A source file that fails to parse leaves its keys out of the results, so
  // writing them would delete those translations. Change nothing instead.
  if (hasErrors) {
    process.exitCode = 1;
    return;
  }

  // i18next-cli also returns every other JSON file beside the locale files, and
  // a namespace whose keys all went away. i18next-parser left those alone.
  const namespaces = new Set(Array.from(extractedKeys.values(), ({ ns }) => ns));

  const outdated = [];
  for (const { path, namespace, newTranslations, existingTranslations } of results) {
    if (!namespaces.has(namespace)) {
      continue;
    }
    // newTranslations also holds existing keys that i18next-cli chose to keep;
    // start from the extracted keys only and let mergeCatalog choose.
    const extracted = Object.fromEntries(
      Object.entries(newTranslations).filter(([key]) => extractedKeys.has(`${namespace}:${key}`)),
    );
    const catalog = mergeCatalog(extracted, existingTranslations);
    if (process.env.CI) {
      if (JSON.stringify(catalog) !== JSON.stringify(existingTranslations)) {
        outdated.push(path);
      }
      continue;
    }
    // Locally, also rewrite a file whose keys match but whose formatting does
    // not, as i18next-parser did.
    const text = `${JSON.stringify(catalog, null, config.extract.indentation)}\n`.replace(
      INVISIBLE,
      escapeInvisible,
    );
    const current = await readFile(path, 'utf8').catch(() => undefined);
    if (text !== current) {
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, text);
    }
  }

  if (outdated.length > 0) {
    // eslint-disable-next-line no-console
    console.error(
      `These locale files are out of date. Run \`pnpm translate\` in packages/i18n and commit the result:\n${outdated.map((path) => `  - ${path}`).join('\n')}`,
    );
    process.exitCode = 1;
  }
})();
