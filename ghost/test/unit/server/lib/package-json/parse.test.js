const assert = require('node:assert/strict');

const os = require('node:os');
const { dirname, join } = require('node:path');
const fs = require('fs-extra');
const parse = require('../../../../../core/server/lib/package-json/parse');

const tmpPackageJson = () => join(fs.mkdtempSync(join(os.tmpdir(), 'ghost-test-')), 'package.json');

describe('package-json parse', function () {
  it('should parse valid package.json', async function () {
    const tmpFile = tmpPackageJson();
    const pkgJson = JSON.stringify({
      name: 'test',
      version: '0.0.0',
    });

    fs.writeFileSync(tmpFile, pkgJson);

    try {
      const pkg = await parse(tmpFile);
      assert.deepEqual(pkg, {
        name: 'test',
        version: '0.0.0',
      });
    } finally {
      fs.removeSync(dirname(tmpFile));
    }
  });

  it('should fail when name is missing', async function () {
    const tmpFile = tmpPackageJson();
    const pkgJson = JSON.stringify({
      version: '0.0.0',
    });

    fs.writeFileSync(tmpFile, pkgJson);

    try {
      await assert.rejects(parse(tmpFile), (err) => {
        assert.equal(err.message, '"name" or "version" is missing from theme package.json file.');
        assert.equal(err.context, tmpFile);
        assert.equal(
          err.help,
          'This will be required in future. Please see https://docs.ghost.org/themes/',
        );
        return true;
      });
    } finally {
      fs.removeSync(dirname(tmpFile));
    }
  });

  it('should fail when version is missing', async function () {
    const tmpFile = tmpPackageJson();
    const pkgJson = JSON.stringify({
      name: 'test',
    });

    fs.writeFileSync(tmpFile, pkgJson);

    try {
      await assert.rejects(parse(tmpFile), (err) => {
        assert.equal(err.message, '"name" or "version" is missing from theme package.json file.');
        assert.equal(err.context, tmpFile);
        assert.equal(
          err.help,
          'This will be required in future. Please see https://docs.ghost.org/themes/',
        );
        return true;
      });
    } finally {
      fs.removeSync(dirname(tmpFile));
    }
  });

  it('should fail when JSON is invalid', async function () {
    const tmpFile = tmpPackageJson();
    const pkgJson = '{name:"test"}';

    fs.writeFileSync(tmpFile, pkgJson);

    try {
      await assert.rejects(parse(tmpFile), (err) => {
        assert.equal(err.message, 'Theme package.json file is malformed');
        assert.equal(err.context, tmpFile);
        assert.equal(
          err.help,
          'This will be required in future. Please see https://docs.ghost.org/themes/',
        );
        return true;
      });
    } finally {
      fs.removeSync(dirname(tmpFile));
    }
  });

  it('should fail when file is missing', async function () {
    const tmpFile = tmpPackageJson();

    fs.removeSync(dirname(tmpFile));
    await assert.rejects(parse(tmpFile), (err) => {
      assert.equal(err.message, 'Could not read package.json file');
      assert.equal(err.context, tmpFile);
      return true;
    });
  });
});
