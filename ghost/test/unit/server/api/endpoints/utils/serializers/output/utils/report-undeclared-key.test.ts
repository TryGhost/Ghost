import assert from 'node:assert/strict';
import logging from '@tryghost/logging';
import sinon from 'sinon';

// require, not import: config-utils and the reporter must resolve to the same CommonJS config
// instance, so values set here are the ones the reporter reads
const configUtils = require('../../../../../../../../utils/config-utils');
const {
  reportUndeclaredKey,
}: typeof import('../../../../../../../../../core/server/api/endpoints/utils/serializers/output/utils/report-undeclared-key') = require('../../../../../../../../../core/server/api/endpoints/utils/serializers/output/utils/report-undeclared-key');

const reader = { api: 'admin', kind: 'user', scopes: 'unlimited' } as const;

describe('Unit: endpoints/utils/serializers/output/utils/report-undeclared-key', function () {
  afterEach(async function () {
    sinon.restore();
    await configUtils.restore();
  });

  it('throws in tests', function () {
    assert.throws(() => reportUndeclaredKey(reader, 'tags[].parent'), /tags\[\]\.parent/);
  });

  it('throws in development', function () {
    configUtils.set('env', 'development');

    assert.throws(() => reportUndeclaredKey(reader, 'tags[].parent'), /tags\[\]\.parent/);
  });

  it('logs each field once per process in production', function () {
    configUtils.set('env', 'production');
    const warn = sinon.stub(logging, 'warn');

    reportUndeclaredKey(reader, 'tags[].a_new_column');
    reportUndeclaredKey(reader, 'tags[].a_new_column');
    reportUndeclaredKey({ ...reader, api: 'content' }, 'tags[].a_new_column');

    assert.equal(warn.callCount, 2);
  });

  it('logs rather than throws in any other environment', function () {
    configUtils.set('env', 'staging');
    const warn = sinon.stub(logging, 'warn');

    reportUndeclaredKey(reader, 'tags[].another_new_column');

    assert.equal(warn.callCount, 1);
  });
});
