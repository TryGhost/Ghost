import assert from 'node:assert/strict';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { promoteContract } from '../promote-contract.ts';
import { checkContracts } from '../../scripts/ci/check-contracts.ts';
import { applyPackageTemplateTokens } from '../../scripts/lib/package-template.ts';

const repo = fileURLToPath(new URL('../../..', import.meta.url));
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

const README_TABLE = `# Contracts

| Package                            | Status     | Other side   | Defines        |
| ---------------------------------- | ---------- | ------------ | -------------- |
| [\`example-shapes\`](example-shapes) | Pre-public | Integrations | Example shapes |
| [\`first-party\`](first-party)       | Private    | Admin        | Shared shapes  |
`;

/**
 * A workspace with one private contract, example-shapes, made from the real
 * contract template with a test-fixture export added, as metafield-types has.
 */
function fixture() {
  const root = mkdtempSync(path.join(tmpdir(), 'gx-promote-'));
  roots.push(root);
  const { packageManager } = JSON.parse(readFileSync(path.join(repo, 'package.json'), 'utf8'));
  writeFileSync(
    path.join(root, 'package.json'),
    JSON.stringify({ name: 'root', version: 'private', private: true, packageManager }),
  );
  writeFileSync(
    path.join(root, 'pnpm-workspace.yaml'),
    "packages:\n  - 'contracts/*'\n  - '!contracts/_template'\n  - 'tools/configs/*'\n",
  );
  cpSync(path.join(repo, '.oxfmtrc.json'), path.join(root, '.oxfmtrc.json'));
  for (const config of ['eslint', 'typescript', 'vitest']) {
    mkdirSync(path.join(root, 'tools/configs', config), { recursive: true });
    writeFileSync(
      path.join(root, 'tools/configs', config, 'package.json'),
      JSON.stringify({ name: `@internal/cfg-${config}`, version: 'private', private: true }),
    );
  }
  cpSync(path.join(repo, 'contracts/_template'), path.join(root, 'contracts/_template'), {
    recursive: true,
  });
  const directory = path.join(root, 'contracts/example-shapes');
  cpSync(path.join(root, 'contracts/_template'), directory, { recursive: true });
  for (const entry of readdirSync(directory, { recursive: true, withFileTypes: true })) {
    if (entry.isFile()) {
      const file = path.join(entry.parentPath, entry.name);
      writeFileSync(
        file,
        applyPackageTemplateTokens(readFileSync(file, 'utf8'), {
          name: 'example-shapes',
          directory: 'contracts/example-shapes',
          description: 'Example shapes.',
        }),
      );
    }
  }
  const manifestPath = path.join(directory, 'package.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  manifest.exports['./test/fixtures'] = {
    source: './test/fixtures/fields.ts',
    types: './test/fixtures/fields.ts',
  };
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  mkdirSync(path.join(directory, 'test/fixtures'), { recursive: true });
  writeFileSync(path.join(directory, 'test/fixtures/fields.ts'), 'export const fields = [];\n');
  writeFileSync(path.join(root, 'contracts/README.md'), README_TABLE);
  return root;
}

const read = (root: string, file: string) => readFileSync(path.join(root, file), 'utf8');

test('promotes a pre-public contract to one that passes the public rules', async () => {
  const root = fixture();
  assert.deepEqual(await checkContracts(root), []);

  const { hasCompatibility } = promoteContract({ name: 'example-shapes', rootDir: root });
  assert.equal(hasCompatibility, false);

  assert.deepEqual(await checkContracts(root), []);
  const manifest = JSON.parse(read(root, 'contracts/example-shapes/package.json'));
  assert.equal(manifest.private, undefined);
  assert.equal(manifest.version, '0.1.0');
  assert.deepEqual(Object.keys(manifest.exports), ['.', './test/fixtures']);
  assert.deepEqual(Object.keys(manifest.publishConfig.exports), ['.']);
  // publishConfig follows exports, and the other fields keep their order.
  const keys = Object.keys(manifest);
  assert.equal(keys.indexOf('publishConfig'), keys.indexOf('exports') + 1);
  assert.equal(keys[1], 'version');

  const readme = read(root, 'contracts/README.md');
  assert.match(readme, /\| \[`example-shapes`\]\(example-shapes\) +\| Public +\|/);
  assert.match(readme, /\| \[`first-party`\]\(first-party\) +\| Private +\|/);

  const changesets = readdirSync(path.join(root, '.changeset'));
  assert.equal(changesets.length, 1);
  assert.equal(
    read(root, `.changeset/${changesets[0]}`),
    '---\n"@tryghost/example-shapes": none\n---\n\nMade the package public at 0.1.0, which is published by hand the first time.\n',
  );
});

test('refuses a contract that is not pre-public, without changing anything', () => {
  const root = fixture();
  const manifestPath = 'contracts/example-shapes/package.json';
  const before = { manifest: read(root, manifestPath), readme: read(root, 'contracts/README.md') };

  // A private contract the package table does not mark pre-public.
  writeFileSync(
    path.join(root, 'contracts/README.md'),
    before.readme.replace('| Pre-public |', '| Private    |'),
  );
  assert.throws(
    () => promoteContract({ name: 'example-shapes', rootDir: root }),
    /must list example-shapes as Pre-public .*found "Private"/,
  );
  assert.equal(read(root, manifestPath), before.manifest);

  writeFileSync(path.join(root, 'contracts/README.md'), before.readme);
  // Exports that are not an object of entry points.
  const arrayExports = JSON.stringify({ ...JSON.parse(before.manifest), exports: [] });
  writeFileSync(path.join(root, manifestPath), arrayExports);
  assert.throws(
    () => promoteContract({ name: 'example-shapes', rootDir: root }),
    /needs a string name and an exports object/,
  );
  assert.equal(read(root, manifestPath), arrayExports);
  assert.equal(read(root, 'contracts/README.md'), before.readme);
  writeFileSync(path.join(root, manifestPath), before.manifest);
  assert.throws(
    () => promoteContract({ name: 'example-shapes', version: '1.x', rootDir: root }),
    /Invalid version "1.x"/,
  );
  promoteContract({ name: 'example-shapes', version: '1.0.0', rootDir: root });
  const promoted = read(root, manifestPath);
  assert.throws(() => promoteContract({ name: 'example-shapes', rootDir: root }), /already public/);
  assert.equal(read(root, manifestPath), promoted);
  assert.equal(readdirSync(path.join(root, '.changeset')).length, 1);
});
