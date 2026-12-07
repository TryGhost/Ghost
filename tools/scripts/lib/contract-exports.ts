import { isDeepStrictEqual } from 'node:util';

/**
 * A test-fixture export of a contract: served from source to consumers' tests,
 * with only the `source` and `types` conditions, both pointing at the same file
 * under `test/fixtures/`. `files` keeps it out of the published package, and a
 * public contract leaves it out of `publishConfig.exports`. Shared by
 * `pnpm lint:contracts` and `pnpm gx contract promote`.
 */
export function isTestFixtureExport(entryPoint: string, entry: unknown): boolean {
  return (
    /^\.\/test\/fixtures(?:\/|$)/.test(entryPoint) &&
    typeof entry === 'object' &&
    entry !== null &&
    !Array.isArray(entry) &&
    isDeepStrictEqual(Object.keys(entry), ['source', 'types']) &&
    'source' in entry &&
    'types' in entry &&
    typeof entry.source === 'string' &&
    entry.source === entry.types &&
    /^\.\/test\/fixtures\/(?:(?!\.\.\/)[^*])+\.ts$/.test(entry.source)
  );
}
