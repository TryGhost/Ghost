import assert from 'node:assert/strict';
import {
  cpSync,
  existsSync,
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
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { ArgumentError, promoteContract } from '../promote-contract.ts';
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

const MANIFEST = 'contracts/example-shapes/package.json';

function editManifest(root: string, change: (manifest: Record<string, unknown>) => void) {
  const manifest = JSON.parse(read(root, MANIFEST));
  change(manifest);
  writeFileSync(path.join(root, MANIFEST), JSON.stringify(manifest));
}

/** Every file promotion writes, so a refusal can be shown to change none of them. */
function snapshot(root: string) {
  const changesets = path.join(root, '.changeset');
  return {
    manifest: read(root, MANIFEST),
    readme: read(root, 'contracts/README.md'),
    changesets: existsSync(changesets) ? readdirSync(changesets) : [],
  };
}

const REFUSALS: Record<
  string,
  { setup?: (root: string) => void; version?: string; error: RegExp | typeof ArgumentError }
> = {
  'a contract the package table does not list as pre-public': {
    setup: (root) =>
      writeFileSync(
        path.join(root, 'contracts/README.md'),
        read(root, 'contracts/README.md').replace('| Pre-public |', '| Private    |'),
      ),
    error: /must list example-shapes as Pre-public .*found "Private"/,
  },
  'array exports': {
    setup: (root) => editManifest(root, (m) => (m.exports = [])),
    error: /needs a string name and version and an exports object/,
  },
  'a manifest without a version': {
    setup: (root) => editManifest(root, (m) => delete m.version),
    error: /needs a string name and version and an exports object/,
  },
  'a contract without a README': {
    setup: (root) => rmSync(path.join(root, 'contracts/example-shapes/README.md')),
    error: /contracts\/example-shapes\/README.md does not exist/,
  },
  'a version that is not semver': { version: '1.x', error: ArgumentError },
  // semver.valid accepts these and returns 0.1.0, so a truthiness check lets them through.
  'a version with a v prefix': { version: 'v0.1.0', error: ArgumentError },
  'a version with spaces': { version: ' 0.1.0 ', error: ArgumentError },
  'a version with build metadata': { version: '0.1.0+build', error: ArgumentError },
};

for (const [description, { setup, version, error }] of Object.entries(REFUSALS)) {
  test(`refuses ${description}, without changing anything`, () => {
    const root = fixture();
    setup?.(root);
    const before = snapshot(root);
    assert.throws(() => promoteContract({ name: 'example-shapes', version, rootDir: root }), error);
    assert.deepEqual(snapshot(root), before);
  });
}

test('refuses a contract that is already public', () => {
  const root = fixture();
  promoteContract({ name: 'example-shapes', version: '1.0.0', rootDir: root });
  const before = snapshot(root);
  assert.throws(() => promoteContract({ name: 'example-shapes', rootDir: root }), /already public/);
  assert.deepEqual(snapshot(root), before);
});

test('puts the manifest and package table back when pnpm change fails', () => {
  const root = fixture();
  const before = snapshot(root);
  // Without pnpm on PATH, the changeset cannot be recorded.
  const { PATH } = process.env;
  process.env.PATH = '';
  try {
    assert.throws(
      () => promoteContract({ name: 'example-shapes', rootDir: root }),
      /pnpm change could not record the changeset.*were put back/,
    );
  } finally {
    process.env.PATH = PATH;
  }
  assert.deepEqual(snapshot(root), before);
  // Nothing is left half done, so the command can run again.
  promoteContract({ name: 'example-shapes', rootDir: root });
  assert.equal(JSON.parse(read(root, MANIFEST)).version, '0.1.0');
});

test('shows the usage for an argument error, and only the reason for a refusal', () => {
  const command = fileURLToPath(new URL('../promote-contract.ts', import.meta.url));
  const run = (...args: string[]) =>
    spawnSync(process.execPath, [command, ...args], { encoding: 'utf8' });
  for (const args of [['--unknown'], ['example', '--version', 'v0.1.0'], []]) {
    const result = run(...args);
    assert.equal(result.status, 1, args.join(' '));
    assert.match(result.stderr, /Usage: pnpm gx contract promote/, args.join(' '));
  }
  // A refusal in the real checkout, which has no such contract.
  const refused = run('no-such-contract');
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /contracts\/no-such-contract\/package.json does not exist/);
  assert.doesNotMatch(refused.stderr, /Usage:/);
});
