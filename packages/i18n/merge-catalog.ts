// i18next-cli keeps and drops a different set of existing variant keys than
// i18next-parser did, so `pnpm translate` merges each locale file with
// i18next-parser's rule instead.

type Catalog = Record<string, string>;

const PLURAL_SUFFIXES = ['zero', 'one', 'two', 'few', 'many', 'other'];
const PLURAL = /_(?:zero|one|two|few|many|other)$/;
const CONTEXT = /_([^_]+)?$/;

const pluralPosition = (key: string) => PLURAL_SUFFIXES.findIndex((suffix) => key.endsWith(suffix));

// Plural forms sort after their base key, in CLDR order.
function compareKeys(a: string, b: string) {
  const baseA = a.replace(PLURAL, '');
  const baseB = b.replace(PLURAL, '');
  return baseA === baseB ? pluralPosition(a) - pluralPosition(b) : baseA.localeCompare(baseB, 'en');
}

/**
 * Builds a locale file from the keys extracted for it, which already carry
 * their existing translations, and the file on disk.
 * An existing key that is no longer extracted stays only when it is a context
 * variant (`Key_short`) of a key that is, or a plural form (`Key_one`) of a key
 * that still has plural forms. Other keys, such as the plural forms of a call
 * that stopped passing `count`, are removed.
 */
export function mergeCatalog(extracted: Catalog, existing: Catalog): Catalog {
  const merged = { ...extracted };
  for (const [key, value] of Object.entries(existing)) {
    if (Object.hasOwn(merged, key)) {
      continue;
    }
    const base = key.replace(PLURAL, '');
    const isContext = CONTEXT.test(base) && Object.hasOwn(merged, base.replace(CONTEXT, ''));
    const isPlural =
      base !== key && PLURAL_SUFFIXES.some((suffix) => Object.hasOwn(merged, `${base}_${suffix}`));
    if (isContext || isPlural) {
      merged[key] = value;
    }
  }
  return Object.fromEntries(Object.entries(merged).sort(([a], [b]) => compareKeys(a, b)));
}
