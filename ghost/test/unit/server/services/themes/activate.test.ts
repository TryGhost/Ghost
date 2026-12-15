import assert from 'node:assert/strict';
import sinon from 'sinon';
import errors from '@tryghost/errors';

// Loaded with require so the stubs land on the same instances activate.js requires
const activate = require('../../../../../core/server/services/themes/activate');
const themeLoader = require('../../../../../core/server/services/themes/loader');
const validate = require('../../../../../core/server/services/themes/validate');
const activator = require('../../../../../core/server/services/themes/activation-bridge');
const logging = require('@tryghost/logging');

const checkedTheme = { results: { error: [] } };

describe('Themes activate', function () {
  describe('loadAndActivate', function () {
    let loadOneTheme: sinon.SinonStub;
    let activateFromBoot: sinon.SinonStub;
    let setActiveTheme: sinon.SinonStub;
    let error: sinon.SinonStub;

    beforeEach(function () {
      loadOneTheme = sinon.stub(themeLoader, 'loadOneTheme');
      loadOneTheme.withArgs('source').resolves({ name: 'source' });
      loadOneTheme.withArgs('casper').rejects(new errors.NotFoundError({ message: 'missing' }));
      loadOneTheme.withArgs('edition').rejects(new errors.NotFoundError({ message: 'missing' }));
      sinon.stub(validate, 'check').resolves(checkedTheme);
      sinon.stub(validate, 'canActivate').returns(true);
      activateFromBoot = sinon.stub(activator, 'activateFromBoot').resolves();
      setActiveTheme = sinon.stub().resolves();
      sinon.stub(logging, 'warn');
      error = sinon.stub(logging, 'error');
    });

    afterEach(function () {
      sinon.restore();
    });

    it('activates Source when Casper is the active theme and is missing', async function () {
      await activate.loadAndActivate('casper', { setActiveTheme });

      sinon.assert.calledOnceWithExactly(setActiveTheme, 'source');
      sinon.assert.calledOnceWithMatch(activateFromBoot, 'source');
      sinon.assert.notCalled(error);
    });

    it('logs a missing theme other than Casper and activates nothing', async function () {
      await activate.loadAndActivate('edition', { setActiveTheme });

      sinon.assert.notCalled(setActiveTheme);
      sinon.assert.notCalled(activateFromBoot);
      sinon.assert.calledOnce(error);
      assert.match(error.firstCall.args[0].message, /"edition" is missing/);
    });

    it('logs the missing theme when the settings write fails', async function () {
      setActiveTheme.rejects(new Error('database unavailable'));

      await activate.loadAndActivate('casper', { setActiveTheme });

      sinon.assert.notCalled(activateFromBoot);
      sinon.assert.calledTwice(error);
      assert.match(error.secondCall.args[0].message, /"casper" is missing/);
    });
  });
});
