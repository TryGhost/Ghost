import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { stripVTControlCharacters } from 'node:util';

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});
async function fixture() {
  const root = await mkdtemp(join(import.meta.dirname, '../.gx-generator-'));
  roots.push(root);
  await mkdir(join(root, 'tools/gx'), { recursive: true });
  await mkdir(join(root, 'tools/scripts/lib'), { recursive: true });
  for (const file of [
    'cli.ts',
    'run-ghost-command.ts',
    'create-package.ts',
    'create-contract.ts',
  ]) {
    await cp(new URL(`../${file}`, import.meta.url), join(root, 'tools/gx', file));
  }
  for (const file of ['constants.ts', 'package-template.ts']) {
    await cp(
      new URL(`../../scripts/lib/${file}`, import.meta.url),
      join(root, 'tools/scripts/lib', file),
    );
  }
  await writeFile(
    join(root, 'package.json'),
    JSON.stringify({
      type: 'module',
      scripts: { gx: 'node tools/gx/cli.ts', 'create-package': 'pnpm gx generate package' },
    }),
  );
  await cp(
    new URL('../../../packages/_template', import.meta.url),
    join(root, 'packages/_template'),
    { recursive: true },
  );
  await cp(
    new URL('../../../contracts/_template', import.meta.url),
    join(root, 'contracts/_template'),
    { recursive: true },
  );
  await writeFile(
    join(root, 'pnpm-workspace.yaml'),
    "packages:\n  - 'packages/**'\n  - '!packages/_template'\n",
  );
  return root;
}
function run(root: string, args: string[]) {
  return spawnSync(process.execPath, [join(root, 'tools/gx/cli.ts'), ...args], {
    cwd: tmpdir(),
    encoding: 'utf8',
  });
}

test('shows root and generator help, and rejects unknown commands', async () => {
  const root = await fixture();
  for (const args of [[], ['--help'], ['-h'], ['generate', 'package', '--help']]) {
    const result = run(root, args);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /pnpm gx/);
    assert.match(result.stdout, /package/);
    if (args.length < 2) {
      assert.match(result.stdout, /services/);
      assert.match(result.stdout, /db/);
      assert.match(result.stdout, /dev/);
    } else {
      assert.match(result.stdout, /Usage: pnpm gx generate package <name> \[options\]/);
    }
  }
  for (const args of [['unknown'], ['unknown', '--help'], ['--help', 'unknown'], ['--version']]) {
    const result = run(root, args);
    assert.equal(result.status, 1, args.join(' '));
    assert.equal(result.stdout, '');
    assert.match(stripVTControlCharacters(result.stderr), /Usage:\s+pnpm gx/);
  }
});

const menus = {
  generate: ['package', 'contract', 'service', 'shared-module', 'golden-email', 'migration'],
  contract: ['promote'],
  dev: ['up', 'down', 'status', 'gc'],
  services: ['list', 'report', 'dependencies', 'audit'],
  db: ['rebuild-development-tables'],
  data: ['generate', 'shift-dates', 'multi-sub-scenarios'],
  benchmark: ['automations-drain', 'recipient-preparation'],
};

for (const [menu, commands] of Object.entries(menus)) {
  test(`${menu} shows its own help without loading a command`, async () => {
    const root = await fixture();
    const result = run(root, [menu]);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, '');
    const output = stripVTControlCharacters(result.stdout);
    assert.ok(output.includes(`pnpm gx ${menu} <command>`), output);
    assert.ok(!output.includes('pnpm gx <command>'), output);
    for (const command of commands) {
      assert.ok(output.includes(command), `Missing ${command}`);
    }
    for (const flag of ['--help', '-h']) {
      const explicit = run(root, [menu, flag]);
      assert.equal(explicit.status, 0, explicit.stderr);
      assert.equal(explicit.stderr, '');
      assert.equal(explicit.stdout, result.stdout);
    }
  });

  test(`${menu} rejects invalid input with its own help`, async () => {
    const root = await fixture();
    for (const args of [['unknown'], ['--unknown'], ['--help', 'unexpected']]) {
      const result = run(root, [menu, ...args]);
      assert.equal(result.status, 1, result.stdout);
      assert.equal(result.stdout, '');
      const output = stripVTControlCharacters(result.stderr);
      assert.ok(output.includes(`pnpm gx ${menu} <command>`), output);
      assert.ok(!output.includes('pnpm gx <command>'), output);
    }
  });
}

test('generates the existing template and registers a nested private package', async () => {
  const root = await fixture();
  const result = run(root, [
    'generate',
    'package',
    'example',
    '--dir',
    'packages/nested/example',
    '--description',
    'Example package.',
  ]);
  assert.equal(result.status, 0, result.stderr);
  const manifest = JSON.parse(
    await readFile(join(root, 'packages/nested/example/package.json'), 'utf8'),
  );
  assert.equal(manifest.name, '@tryghost/example');
  assert.equal(manifest.description, 'Example package.');
  assert.equal(manifest.repository.directory, 'packages/nested/example');
  assert.equal(manifest.private, true);
  // The non-semver placeholder keeps the package out of `pnpm version`.
  assert.equal(manifest.version, 'private');
  assert.equal(manifest.ghostPackage.goldenPath, 'compliant');
});

test('preserves the original invalid-name, outside-directory and existing-destination errors', async () => {
  const root = await fixture();
  const before = await readFile(join(root, 'pnpm-workspace.yaml'), 'utf8');
  for (const args of [
    ['generate', 'package'],
    ['generate', 'package', 'valid', '--unknown-option'],
    ['generate', 'package', 'Bad_Name'],
    ['generate', 'package', 'valid', '--dir', '../outside'],
  ]) {
    const result = run(root, args);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.match(
      result.stderr,
      /Missing package name|Unknown option|Invalid package name|inside the repository/,
    );
  }
  await mkdir(join(root, 'packages/existing'));
  await writeFile(join(root, 'packages/existing/keep.txt'), 'keep');
  const result = run(root, ['generate', 'package', 'existing']);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /already exists/);
  assert.equal(await readFile(join(root, 'packages/existing/keep.txt'), 'utf8'), 'keep');
  assert.equal(await readFile(join(root, 'pnpm-workspace.yaml'), 'utf8'), before);
});

test('generates a private contract from the contract template', async () => {
  const root = await fixture();
  const result = run(root, [
    'generate',
    'contract',
    'example-contracts',
    '--description',
    'The "example" shapes.',
  ]);
  assert.equal(result.status, 0, result.stderr);
  const directory = join(root, 'contracts/example-contracts');
  const manifest = JSON.parse(await readFile(join(directory, 'package.json'), 'utf8'));
  assert.equal(manifest.name, '@tryghost/example-contracts');
  // A quote in the description must not break the manifest.
  assert.equal(manifest.description, 'The "example" shapes.');
  assert.equal(manifest.repository.directory, 'contracts/example-contracts');
  assert.equal(manifest.private, true);
  assert.equal(manifest.version, 'private');
  // Contracts are not on the packages/ golden path.
  assert.equal(manifest.ghostPackage, undefined);
  assert.match(
    await readFile(join(directory, 'test/index.test.ts'), 'utf8'),
    /describe\('@tryghost\/example-contracts'/,
  );
  assert.match(
    await readFile(join(directory, 'README.md'), 'utf8'),
    /^# @tryghost\/example-contracts\n\nThe "example" shapes\.\n/,
  );
});

test('refuses an invalid contract name or an existing contract', async () => {
  const root = await fixture();
  for (const [args, message] of [
    [['generate', 'contract'], /Missing contract name/],
    [['generate', 'contract', 'Bad_Name'], /Invalid contract name/],
    [['generate', 'contract', 'valid', '--dir', 'packages/valid'], /Unknown option/],
  ] as const) {
    const result = run(root, [...args]);
    assert.equal(result.status, 1, args.join(' '));
    assert.match(result.stderr, message);
  }
  await mkdir(join(root, 'contracts/existing'));
  await writeFile(join(root, 'contracts/existing/keep.txt'), 'keep');
  const result = run(root, ['generate', 'contract', 'existing']);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /contracts\/existing already exists/);
  assert.equal(await readFile(join(root, 'contracts/existing/keep.txt'), 'utf8'), 'keep');
});
