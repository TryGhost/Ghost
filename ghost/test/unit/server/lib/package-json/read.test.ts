import assert from 'node:assert/strict';

import os from 'node:os';
import { join } from 'path';
import fs from 'fs-extra';
// @ts-expect-error This module lacks type definitions.
import packageJSON from '../../../../../core/server/lib/package-json';

describe('package-json read', function () {
  let packagePath: string;

  beforeEach(function () {
    packagePath = fs.mkdtempSync(join(os.tmpdir(), 'ghost-test-'));
  });

  afterEach(function () {
    fs.removeSync(packagePath);
  });

  describe('readPackages', function () {
    it('should read directory and ignore unneeded items', async function () {
      // create example theme
      fs.mkdirSync(join(packagePath, 'casper'));
      fs.writeFileSync(join(packagePath, 'casper', 'index.hbs'), '');

      // create some trash
      fs.mkdirSync(join(packagePath, 'node_modules'));
      fs.mkdirSync(join(packagePath, 'bower_components'));
      fs.mkdirSync(join(packagePath, '.git'));
      fs.writeFileSync(join(packagePath, '.DS_Store'), '');

      const pkgs = await packageJSON.readPackages(packagePath);
      assert.deepEqual(pkgs, {
        casper: {
          name: 'casper',
          path: join(packagePath, 'casper'),
          'package.json': null,
        },
      });
    });

    it('should read directory and parse package.json files', async function () {
      const pkgJson = JSON.stringify({
        name: 'test',
        version: '0.0.0',
      });

      // create example theme
      fs.mkdirSync(join(packagePath, 'testtheme'));
      fs.writeFileSync(join(packagePath, 'testtheme', 'package.json'), pkgJson);
      fs.writeFileSync(join(packagePath, 'testtheme', 'index.hbs'), '');

      const pkgs = await packageJSON.readPackages(packagePath);
      assert.deepEqual(pkgs, {
        testtheme: {
          name: 'testtheme',
          path: join(packagePath, 'testtheme'),
          'package.json': {
            name: 'test',
            version: '0.0.0',
          },
        },
      });
    });

    it('should read directory and ignore invalid package.json files', async function () {
      const pkgJson = JSON.stringify({
        name: 'test',
      });

      // create example theme
      fs.mkdirSync(join(packagePath, 'testtheme'));
      fs.writeFileSync(join(packagePath, 'testtheme', 'package.json'), pkgJson);
      fs.writeFileSync(join(packagePath, 'testtheme', 'index.hbs'), '');

      const pkgs = await packageJSON.readPackages(packagePath);
      assert.deepEqual(pkgs, {
        testtheme: {
          name: 'testtheme',
          path: join(packagePath, 'testtheme'),
          'package.json': null,
        },
      });
    });

    it('should read directory and include symlinked directories', async function () {
      const pkgJson = JSON.stringify({
        name: 'test',
      });

      // create example theme
      fs.mkdirSync(join(packagePath, 'testtheme'));
      fs.writeFileSync(join(packagePath, 'testtheme', 'package.json'), pkgJson);
      fs.writeFileSync(join(packagePath, 'testtheme', 'index.hbs'), '');

      // Symlink one theme to the other so we should have 2 themes
      fs.symlinkSync(join(packagePath, 'testtheme'), join(packagePath, 'testtheme2'));

      const pkgs = await packageJSON.readPackages(packagePath);
      assert.deepEqual(pkgs, {
        testtheme: {
          name: 'testtheme',
          path: join(packagePath, 'testtheme'),
          'package.json': null,
        },
        testtheme2: {
          name: 'testtheme2',
          path: join(packagePath, 'testtheme2'),
          'package.json': null,
        },
      });
    });

    it('should read directory and ignore invalid symlinks', async function () {
      const pkgJson = JSON.stringify({
        name: 'test',
      });

      // create example theme
      fs.mkdirSync(join(packagePath, 'testtheme'));
      fs.writeFileSync(join(packagePath, 'testtheme', 'package.json'), pkgJson);
      fs.writeFileSync(join(packagePath, 'testtheme', 'index.hbs'), '');

      // Create a symlink that has a missing source dir
      fs.symlinkSync(join(packagePath, 'missing-dir'), join(packagePath, 'source'));

      const pkgs = await packageJSON.readPackages(packagePath);
      assert.deepEqual(pkgs, {
        testtheme: {
          name: 'testtheme',
          path: join(packagePath, 'testtheme'),
          'package.json': null,
        },
      });
    });
  });

  describe('readPackage', function () {
    it('should read directory and ignore unneeded items', async function () {
      // create example theme
      fs.mkdirSync(join(packagePath, 'casper'));
      fs.writeFileSync(join(packagePath, 'casper', 'index.hbs'), '');

      // create some trash
      fs.mkdirSync(join(packagePath, 'node_modules'));
      fs.mkdirSync(join(packagePath, 'bower_components'));
      fs.mkdirSync(join(packagePath, '.git'));
      fs.writeFileSync(join(packagePath, '.DS_Store'), '');

      const pkgs = await packageJSON.readPackage(packagePath, 'casper');
      assert.deepEqual(pkgs, {
        casper: {
          name: 'casper',
          path: join(packagePath, 'casper'),
          'package.json': null,
        },
      });
    });

    it('should read directory and parse package.json files', async function () {
      const pkgJson = JSON.stringify({
        name: 'test',
        version: '0.0.0',
      });

      // create example theme
      fs.mkdirSync(join(packagePath, 'testtheme'));
      fs.writeFileSync(join(packagePath, 'testtheme', 'package.json'), pkgJson);
      fs.writeFileSync(join(packagePath, 'testtheme', 'index.hbs'), '');

      const pkgs = await packageJSON.readPackage(packagePath, 'testtheme');
      assert.deepEqual(pkgs, {
        testtheme: {
          name: 'testtheme',
          path: join(packagePath, 'testtheme'),
          'package.json': {
            name: 'test',
            version: '0.0.0',
          },
        },
      });
    });

    it('should read directory and ignore invalid package.json files', async function () {
      const pkgJson = JSON.stringify({
        name: 'test',
      });

      // create example theme
      fs.mkdirSync(join(packagePath, 'testtheme'));
      fs.writeFileSync(join(packagePath, 'testtheme', 'package.json'), pkgJson);
      fs.writeFileSync(join(packagePath, 'testtheme', 'index.hbs'), '');

      const pkgs = await packageJSON.readPackage(packagePath, 'testtheme');
      assert.deepEqual(pkgs, {
        testtheme: {
          name: 'testtheme',
          path: join(packagePath, 'testtheme'),
          'package.json': null,
        },
      });
    });

    it('should read directory and include only single requested package', async function () {
      // create trash
      fs.writeFileSync(join(packagePath, 'casper.zip'), '');
      fs.writeFileSync(join(packagePath, '.DS_Store'), '');

      // create actual theme
      fs.mkdirSync(join(packagePath, 'casper'));
      fs.mkdirSync(join(packagePath, 'casper', 'partials'));
      fs.writeFileSync(join(packagePath, 'casper', 'index.hbs'), '');
      fs.writeFileSync(join(packagePath, 'casper', 'partials', 'navigation.hbs'), '');
      fs.mkdirSync(join(packagePath, 'not-casper'));
      fs.writeFileSync(join(packagePath, 'not-casper', 'index.hbs'), '');

      const pkgs = await packageJSON.readPackage(packagePath, 'casper');
      assert.deepEqual(pkgs, {
        casper: {
          name: 'casper',
          path: join(packagePath, 'casper'),
          'package.json': null,
        },
      });
    });

    it('should return an error if package cannot be found', async function () {
      // create trash
      fs.writeFileSync(join(packagePath, 'casper.zip'), '');
      fs.writeFileSync(join(packagePath, '.DS_Store'), '');

      await assert.rejects(async () => {
        await packageJSON.readPackage(packagePath, 'casper');
      }, /Package not found/);
    });

    it('should return empty object if package is not a directory', async function () {
      // create trash
      fs.writeFileSync(join(packagePath, 'casper.zip'), '');
      fs.writeFileSync(join(packagePath, '.DS_Store'), '');

      const pkgs = await packageJSON.readPackage(packagePath, 'casper.zip');
      assert.deepEqual(pkgs, {});
    });
  });
});
