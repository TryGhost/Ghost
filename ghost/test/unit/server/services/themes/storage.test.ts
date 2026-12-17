import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'fs-extra';
import sinon from 'sinon';
import configUtils from '../../../../utils/config-utils';

// Loaded with require so the stubs land on the same instances storage.js requires
const storage = require('../../../../../core/server/services/themes/storage');
const ThemeStorage = require('../../../../../core/server/services/themes/theme-storage');
const validate = require('../../../../../core/server/services/themes/validate');
const themeLoader = require('../../../../../core/server/services/themes/loader');
const activator = require('../../../../../core/server/services/themes/activation-bridge');
const list = require('../../../../../core/server/services/themes/list');
const packageJSON = require('../../../../../core/server/lib/package-json');
const bridge = require('../../../../../core/bridge');
const settingsCache = require('../../../../../core/shared/settings-cache');

describe('Themes storage', function () {
  describe('zipToFile', function () {
    it('rejects a theme that is not installed', async function () {
      await assert.rejects(storage.zipToFile('not-installed', '/tmp/not-installed.zip'), {
        name: 'BadRequestError',
      });
    });
  });

  describe('content folder', function () {
    const contentFolders: string[] = [];

    const createContentFolderWithTheme = async (themeName: string) => {
      const contentFolder = await fs.mkdtemp(path.join(os.tmpdir(), 'ghost-theme-storage-'));
      contentFolders.push(contentFolder);
      await fs.ensureDir(path.join(contentFolder, 'themes', themeName));

      return contentFolder;
    };

    afterEach(async function () {
      sinon.restore();
      await configUtils.restore();
      await Promise.all(contentFolders.splice(0).map((contentFolder) => fs.remove(contentFolder)));
    });

    it('uses the themes folder configured when each operation runs', async function () {
      const firstContentFolder = await createContentFolderWithTheme('my-theme');
      const secondContentFolder = await createContentFolderWithTheme('my-theme');
      sinon.stub(list, 'get').returns({});
      sinon.stub(list, 'del');
      sinon.stub(settingsCache, 'get').withArgs('active_theme').returns('source');

      configUtils.set('paths:contentPath', firstContentFolder);
      await storage.destroy('my-theme');
      assert.equal(await fs.pathExists(path.join(firstContentFolder, 'themes', 'my-theme')), false);

      configUtils.set('paths:contentPath', secondContentFolder);
      await storage.destroy('my-theme');
      assert.equal(
        await fs.pathExists(path.join(secondContentFolder, 'themes', 'my-theme')),
        false,
      );
    });
  });

  describe('setFromZip', function () {
    const zip = { name: 'my-theme.zip', path: '/tmp/my-theme.zip' };

    let save: sinon.SinonStub;
    let rename: sinon.SinonStub;
    let exists: sinon.SinonStub;
    let remove: sinon.SinonStub;

    beforeEach(function () {
      sinon.stub(validate, 'checkSafe').resolves({ path: '/tmp/does-not-exist-extracted-theme' });
      sinon.stub(validate, 'getErrorsFromCheckedTheme').returns({ errors: [], warnings: [] });
      exists = sinon.stub(ThemeStorage.prototype, 'exists').resolves(true);
      remove = sinon.stub(ThemeStorage.prototype, 'delete').resolves();
      save = sinon.stub(ThemeStorage.prototype, 'save').resolves();
      rename = sinon.stub(ThemeStorage.prototype, 'rename').resolves();
      sinon.stub(themeLoader, 'loadOneTheme').resolves({});
      sinon.stub(activator, 'activateFromAPIOverride').resolves();
      sinon.stub(settingsCache, 'get').withArgs('active_theme').returns('my-theme');
      sinon.stub(list, 'get').returns({});
      sinon.stub(packageJSON, 'filter').returns([{ name: 'my-theme' }]);
      sinon.stub(bridge, 'getActiveTheme').returns(undefined);
    });

    afterEach(function () {
      sinon.restore();
    });

    it('copies the new theme in before moving the live theme aside', async function () {
      await storage.setFromZip(zip);

      const stagingName = save.firstCall.args[0].name;
      assert.match(stagingName, /^my-theme_[0-9a-f]{24}$/);

      assert.equal(rename.callCount, 2);
      const [liveName, backupName] = rename.firstCall.args;
      assert.equal(liveName, 'my-theme');
      assert.notEqual(backupName, stagingName);
      assert.deepEqual(rename.secondCall.args, [stagingName, 'my-theme']);

      sinon.assert.callOrder(save, rename);
    });

    it('leaves the live theme in place when the copy fails', async function () {
      save.rejects(new Error('disk full'));

      await assert.rejects(storage.setFromZip(zip), { message: 'disk full' });

      sinon.assert.notCalled(rename);
    });

    it('restores the backup before deleting it when promoting the staged theme fails', async function () {
      rename.onSecondCall().rejects(new Error('rename failed'));
      exists.onSecondCall().resolves(false);

      await assert.rejects(storage.setFromZip(zip), { message: 'rename failed' });

      const backupName = rename.firstCall.args[1];
      assert.deepEqual(rename.thirdCall.args, [backupName, 'my-theme']);

      const deleteBackup = remove.getCalls().find((call) => call.args[0] === backupName);
      assert.ok(deleteBackup);
      assert.ok(rename.thirdCall.calledBefore(deleteBackup));
    });

    it('installs a casper.zip, which Ghost no longer bundles', async function () {
      (packageJSON.filter as sinon.SinonStub).returns([{ name: 'casper' }]);

      await storage.setFromZip({ name: 'casper.zip', path: '/tmp/casper.zip' });

      sinon.assert.called(save);
    });

    it('refuses a source.zip, which would replace the default theme', async function () {
      await assert.rejects(storage.setFromZip({ name: 'source.zip', path: '/tmp/source.zip' }), {
        name: 'ValidationError',
      });

      sinon.assert.notCalled(save);
    });
  });

  describe('destroy', function () {
    let remove: sinon.SinonStub;

    beforeEach(function () {
      remove = sinon.stub(ThemeStorage.prototype, 'delete').resolves();
      sinon.stub(settingsCache, 'get').withArgs('active_theme').returns('source');
      sinon.stub(list, 'get').returns({});
      sinon.stub(list, 'del');
    });

    afterEach(function () {
      sinon.restore();
    });

    it('deletes an inactive Casper like any other theme', async function () {
      await storage.destroy('casper');

      sinon.assert.calledOnceWithExactly(remove, 'casper');
    });

    it('refuses to delete Source, the default theme', async function () {
      await assert.rejects(storage.destroy('source'), { name: 'ValidationError' });

      sinon.assert.notCalled(remove);
    });
  });
});
