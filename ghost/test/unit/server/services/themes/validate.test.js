const sinon = require('sinon');
const validate = require('../../../../../core/server/services/themes/validate');
const list = require('../../../../../core/server/services/themes/list');
const gscan = require('gscan');
const assert = require('node:assert/strict');
const adapterManager =
  require('../../../../../core/legacy-registry/adapter-manager').getAdapterManager();
const InMemoryCache = require('../../../../../core/server/adapters/cache/MemoryCache');
const logging = require('@tryghost/logging');
const _ = require('lodash');
const config = require('../../../../../core/shared/config');

describe('Themes', function () {
  let checkZipStub;
  let checkStub;
  let formatStub;
  let adapterStub;
  let loggingStub;

  beforeEach(function () {
    checkZipStub = sinon.stub(gscan, 'checkZip');
    checkStub = sinon.stub(gscan, 'check');
    formatStub = sinon.stub(gscan, 'format');
  });

  afterEach(function () {
    sinon.restore();
  });

  describe('Validate', function () {
    const testTheme = {
      name: 'supertheme',
      version: '1.0.0',
      path: '/path/to/theme',
    };

    beforeEach(function () {
      adapterStub = sinon.stub(adapterManager, 'getAdapter').returns(new InMemoryCache());
      validate.init();
    });

    afterEach(function () {
      adapterStub.restore();
    });

    it('[success] validates a valid zipped theme', function () {
      checkZipStub.resolves({});
      formatStub.returns({ results: { error: [] } });

      return validate.check(testTheme.name, testTheme, { isZip: true }).then((checkedTheme) => {
        sinon.assert.calledOnce(checkZipStub);
        sinon.assert.calledWith(checkZipStub, testTheme);
        sinon.assert.calledWith(
          checkZipStub,
          testTheme,
          sinon.match({
            limits: {
              perEntryUncompressedBytes: config.get('theme:uploadLimits:entryUncompressedBytes'),
              totalUncompressedBytes: config.get('theme:uploadLimits:totalUncompressedBytes'),
            },
          }),
        );
        sinon.assert.notCalled(checkStub);
        sinon.assert.calledOnce(formatStub);
        assert(_.isPlainObject(checkedTheme));

        assert.equal(validate.canActivate(checkedTheme), true);
      });
    });

    it('[success] validates a valid unzipped theme', function () {
      checkStub.resolves({});
      formatStub.returns({ results: { error: [] } });

      return validate.check(testTheme.name, testTheme, { isZip: false }).then((checkedTheme) => {
        sinon.assert.notCalled(checkZipStub);
        sinon.assert.calledOnce(checkStub);
        sinon.assert.calledWith(checkStub, testTheme.path);
        sinon.assert.calledOnce(formatStub);
        assert(_.isPlainObject(checkedTheme));

        assert.equal(validate.canActivate(checkedTheme), true);
      });
    });

    it('[failure] validates an invalid zipped theme', function () {
      checkZipStub.resolves({});
      formatStub.returns({
        results: {
          error: [
            {
              fatal: true,
              level: 'error',
              rule: 'Replace the <code>{{#if author.cover}}</code> helper with <code>{{#if author.cover_image}}</code>',
              details:
                'The <code>cover</code> attribute was replaced with <code>cover_image</code>.<br>Instead of <code>{{#if author.cover}}</code> you need to use <code>{{#if author.cover_image}}</code>.<br>See the object attributes of <code>author</code> <a href="https://docs.ghost.org/themes/contexts/author/#author-object-attributes" target=_blank>here</a>.',
              failures: [{}],
              code: 'GS001-DEPR-CON-AC',
            },
          ],
          hasFatalErrors: true,
        },
      });

      return validate.check(testTheme.name, testTheme, { isZip: true }).then((checkedTheme) => {
        sinon.assert.calledOnce(checkZipStub);
        sinon.assert.calledWith(checkZipStub, testTheme);
        sinon.assert.notCalled(checkStub);
        sinon.assert.calledOnce(formatStub);

        assert.equal(validate.canActivate(checkedTheme), false);
      });
    });

    it('[failure] validates an invalid unzipped theme', function () {
      checkStub.resolves({});
      formatStub.returns({
        results: {
          error: [
            {
              fatal: true,
              level: 'error',
              rule: 'Replace the <code>{{#if author.cover}}</code> helper with <code>{{#if author.cover_image}}</code>',
              details:
                'The <code>cover</code> attribute was replaced with <code>cover_image</code>.<br>Instead of <code>{{#if author.cover}}</code> you need to use <code>{{#if author.cover_image}}</code>.<br>See the object attributes of <code>author</code> <a href="https://docs.ghost.org/themes/contexts/author/#author-object-attributes" target=_blank>here</a>.',
              failures: [{}],
              code: 'GS001-DEPR-CON-AC',
            },
          ],
          hasFatalErrors: true,
        },
      });

      return validate.check(testTheme.name, testTheme, { isZip: false }).then((checkedTheme) => {
        sinon.assert.calledOnce(checkStub);
        sinon.assert.calledWith(checkStub, testTheme.path);
        sinon.assert.notCalled(checkZipStub);
        sinon.assert.calledOnce(formatStub);

        assert.equal(validate.canActivate(checkedTheme), false);
      });
    });

    it('[failure] can handle a corrupt zip file', async function () {
      checkZipStub.rejects(new Error('invalid zip file'));
      formatStub.returns({ results: { error: [] } });

      await assert.rejects(() => validate.check(testTheme.name, testTheme, { isZip: true }), {
        message: 'invalid zip file',
      });

      sinon.assert.calledOnce(checkZipStub);
      sinon.assert.calledWith(checkZipStub, testTheme);
      sinon.assert.notCalled(checkStub);
      sinon.assert.notCalled(formatStub);
    });
  });

  describe('getThemeErrors', function () {
    const testTheme = {
      name: 'supertheme',
      version: '1.0.0',
      path: '/path/to/theme',
    };

    // A fresh gscan cache per test, so each one decides whether a result is cached
    beforeEach(function () {
      adapterStub = sinon.stub(adapterManager, 'getAdapter').returns(new InMemoryCache());
      list.set(testTheme.name, testTheme);
      validate.init();
    });

    afterEach(function () {
      list.del(testTheme.name);
    });

    it('Does an initial check if not cached yet', async function () {
      checkStub.resolves({});
      formatStub.returns({ results: { error: [{ hello: 'world' }] } });

      const checkedTheme = await validate.getThemeErrors(testTheme.name);
      sinon.assert.calledOnce(checkStub);
      sinon.assert.calledOnce(formatStub);
      assert.deepEqual(checkedTheme, { errors: [{ hello: 'world' }], warnings: [] });
    });

    it('Reuses same result if called again', async function () {
      checkStub.resolves({});
      formatStub.returns({ results: { error: [{ hello: 'world' }] } });
      await validate.getThemeErrors(testTheme.name);
      checkStub.resetHistory();
      formatStub.resetHistory();

      const checkedTheme = await validate.getThemeErrors(testTheme.name);
      sinon.assert.notCalled(checkStub);
      sinon.assert.notCalled(formatStub);
      assert.deepEqual(checkedTheme, { errors: [{ hello: 'world' }], warnings: [] });
    });

    it('Keeps the result of the installed theme when a zip with the same name fails validation', async function () {
      checkStub.resolves({});
      formatStub.returns({ results: { error: [] } });
      await validate.getThemeErrors(testTheme.name);

      checkZipStub.resolves({});
      formatStub.returns({
        results: { error: [{ fatal: true, code: 'GS005-TPL-ERR' }], hasFatalErrors: true },
      });
      await validate.check(testTheme.name, testTheme, { isZip: true });
      checkStub.resetHistory();

      const checkedTheme = await validate.getThemeErrors(testTheme.name);
      sinon.assert.notCalled(checkStub);
      assert.deepEqual(checkedTheme, { errors: [], warnings: [] });
    });

    it('Replaces the result of the installed theme when a zip with the same name passes validation', async function () {
      checkStub.resolves({});
      formatStub.returns({ results: { error: [{ hello: 'world' }] } });
      await validate.getThemeErrors(testTheme.name);

      checkZipStub.resolves({});
      formatStub.returns({ results: { error: [] } });
      await validate.check(testTheme.name, testTheme, { isZip: true });
      checkStub.resetHistory();

      const checkedTheme = await validate.getThemeErrors(testTheme.name);
      sinon.assert.notCalled(checkStub);
      assert.deepEqual(checkedTheme, { errors: [], warnings: [] });
    });

    it('Throws for invalid theme names', async function () {
      await assert.rejects(
        validate.getThemeErrors('invalid-theme-name'),
        /Theme "invalid-theme-name" is not loaded and cannot be checked/,
      );
    });

    it('Silently fails when cache adapter throws', async function () {
      loggingStub = sinon.stub(logging, 'error');
      adapterStub.returns({
        get: () => {
          throw new Error('test');
        },
        set: () => {},
      });
      validate.init();

      checkStub.resolves({});
      formatStub.returns({ results: { error: [{ hello: 'world' }] } });

      const checkedTheme = await validate.getThemeErrors(testTheme.name);
      sinon.assert.calledOnce(checkStub);
      sinon.assert.calledOnce(formatStub);
      // Two calls to logging.error occur in the check function
      sinon.assert.calledTwice(loggingStub);
      assert.deepEqual(checkedTheme, { errors: [{ hello: 'world' }], warnings: [] });
    });
  });
});
