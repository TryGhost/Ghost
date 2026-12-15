import { describe, it, beforeEach, afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isValidSlug, createMigration } from '../create-migration.ts';

describe('gx/create-migration', function () {
  describe('isValidSlug', function () {
    it('accepts valid kebab-case slugs', function () {
      assert.ok(isValidSlug('add-column'));
      assert.ok(isValidSlug('fix-index'));
      assert.ok(isValidSlug('a'));
      assert.ok(isValidSlug('add-mentions-table'));
      assert.ok(isValidSlug('a1'));
      assert.ok(isValidSlug('123'));
    });

    it('rejects invalid slugs', function () {
      assert.ok(!isValidSlug(undefined));
      assert.ok(!isValidSlug(''));
      assert.ok(!isValidSlug('has spaces'));
      assert.ok(!isValidSlug('UPPER'));
      assert.ok(!isValidSlug('camelCase'));
      assert.ok(!isValidSlug('has_underscores'));
      assert.ok(!isValidSlug('-leading'));
      assert.ok(!isValidSlug('trailing-'));
      assert.ok(!isValidSlug('double--hyphen'));
      assert.ok(!isValidSlug('special!chars'));
      assert.ok(!isValidSlug('path/slash'));
    });
  });

  describe('createMigration', function () {
    let tmpDir: string;
    let coreDir: string;

    beforeEach(function () {
      tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ghost-migration-test-'));
      coreDir = path.join(tmpDir, 'core');

      fs.mkdirSync(path.join(coreDir, 'core', 'server', 'data', 'migrations', 'versions'), {
        recursive: true,
      });
    });

    afterEach(function () {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    function writePackageJson(dir: string, version: string) {
      fs.writeFileSync(
        path.join(dir, 'package.json'),
        JSON.stringify({ name: 'ghost', version }, null, 2) + '\n',
      );
    }

    function readVersion(dir: string): string {
      const packageJson: unknown = JSON.parse(
        fs.readFileSync(path.join(dir, 'package.json'), 'utf8'),
      );
      assert(
        typeof packageJson === 'object' &&
          packageJson !== null &&
          'version' in packageJson &&
          typeof packageJson.version === 'string',
        'Invalid package version',
      );
      return packageJson.version;
    }

    const versionsDir = () =>
      path.join(coreDir, 'core', 'server', 'data', 'migrations', 'versions');

    it('creates a migration file in the next folder', function () {
      writePackageJson(coreDir, '6.34.1-rc.0');

      const result = createMigration({
        slug: 'add-column',
        coreDir,
        date: new Date('2026-02-23T10:30:00Z'),
      });

      assert.equal(
        result.migrationPath,
        path.join(versionsDir(), 'next', '2026-02-23-10-30-00-add-column.ts'),
      );
      assert.ok(fs.existsSync(result.migrationPath));
    });

    it('writes the migration template', function () {
      writePackageJson(coreDir, '6.34.1-rc.0');

      const { migrationPath } = createMigration({
        slug: 'test-migration',
        coreDir,
        date: new Date('2026-01-01T00:00:00Z'),
      });

      const content = fs.readFileSync(migrationPath, 'utf8');
      assert.ok(content.includes("import logging from '@tryghost/logging'"));
      assert.ok(content.includes('createNonTransactionalMigration'));
      assert.ok(content.includes('createTransactionalMigration'));
      assert.ok(content.includes('export default /**/;'));
    });

    it('places subsequent migrations in the next folder too', function () {
      writePackageJson(coreDir, '6.34.1-rc.0');
      fs.mkdirSync(path.join(versionsDir(), 'next'));
      fs.writeFileSync(path.join(versionsDir(), 'next', '.gitkeep'), '');

      const first = createMigration({
        slug: 'first-migration',
        coreDir,
        date: new Date('2026-01-01T00:00:00Z'),
      });
      const second = createMigration({
        slug: 'second-migration',
        coreDir,
        date: new Date('2026-01-02T00:00:00Z'),
      });

      assert.equal(path.dirname(first.migrationPath), path.join(versionsDir(), 'next'));
      assert.equal(path.dirname(second.migrationPath), path.join(versionsDir(), 'next'));
    });

    it('uses the next folder beside a numbered folder that is not released yet', function () {
      writePackageJson(coreDir, '6.35.0-rc.0');
      fs.mkdirSync(path.join(versionsDir(), '6.35'));

      const result = createMigration({
        slug: 'rc-migration',
        coreDir,
        date: new Date('2026-01-01T00:00:00Z'),
      });

      assert.equal(path.dirname(result.migrationPath), path.join(versionsDir(), 'next'));
      assert.deepEqual(fs.readdirSync(path.join(versionsDir(), '6.35')), []);
    });

    it('leaves the package versions as they are', function () {
      writePackageJson(coreDir, '6.34.1-rc.0');
      const adminDir = path.join(tmpDir, 'admin');
      fs.mkdirSync(adminDir, { recursive: true });
      writePackageJson(adminDir, '6.34.1-rc.0');

      createMigration({
        slug: 'first-migration',
        coreDir,
        date: new Date('2026-01-01T00:00:00Z'),
      });

      assert.equal(readVersion(coreDir), '6.34.1-rc.0');
      assert.equal(readVersion(adminDir), '6.34.1-rc.0');
    });

    it('throws for invalid slug', function () {
      writePackageJson(coreDir, '6.34.1-rc.0');

      assert.throws(() => createMigration({ slug: 'INVALID', coreDir }), /Invalid slug/);
    });

    it('throws for missing slug', function () {
      writePackageJson(coreDir, '6.34.1-rc.0');

      assert.throws(
        // Exercise an untyped caller omitting the required slug.
        () => Reflect.apply(createMigration, undefined, [{ coreDir }]),
        /Invalid slug/,
      );
    });
  });
});

test('gx migration writes into its checkout from another directory', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gx-migration-cli-'));
  try {
    const gxDir = path.join(root, 'tools/gx');
    fs.mkdirSync(gxDir, { recursive: true });
    for (const file of ['cli.ts', 'run-ghost-command.ts', 'create-migration.ts']) {
      fs.copyFileSync(new URL(`../${file}`, import.meta.url), path.join(gxDir, file));
    }
    fs.symlinkSync(
      fileURLToPath(new URL('../node_modules', import.meta.url)),
      path.join(gxDir, 'node_modules'),
    );
    fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ type: 'module' }));
    fs.mkdirSync(path.join(root, 'ghost'));
    fs.writeFileSync(
      path.join(root, 'ghost/package.json'),
      JSON.stringify({ version: '6.34.1-rc.0' }),
    );
    const cli = path.join(gxDir, 'cli.ts');
    const result = spawnSync(process.execPath, [cli, 'generate', 'migration', 'add-example'], {
      cwd: os.tmpdir(),
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
    const folder = path.join(root, 'ghost/core/server/data/migrations/versions/next');
    assert.match(
      fs.readdirSync(folder)[0] ?? '',
      /^\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-\d{2}-add-example\.ts$/,
    );
    assert.equal(
      JSON.parse(fs.readFileSync(path.join(root, 'ghost/package.json'), 'utf8')).version,
      '6.34.1-rc.0',
    );
    const usage = spawnSync(process.execPath, [cli, 'generate', 'migration'], {
      cwd: os.tmpdir(),
      encoding: 'utf8',
    });
    assert.equal(usage.status, 1);
    assert.match(usage.stderr, /pnpm gx generate migration/);
    const invalid = spawnSync(process.execPath, [cli, 'generate', 'migration', 'INVALID'], {
      cwd: os.tmpdir(),
      encoding: 'utf8',
    });
    assert.equal(invalid.status, 1);
    assert.match(invalid.stderr, /Invalid slug/);
    assert.equal(fs.readdirSync(folder).length, 1);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
