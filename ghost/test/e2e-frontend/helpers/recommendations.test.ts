import assert from 'node:assert/strict';
import { promisify } from 'node:util';
import sinon from 'sinon';

const testUtils = require('../../utils');
const configUtils = require('../../utils/config-utils');
const { restoreHandlebarsAfterSuite } = require('../../utils/handlebars-state');
const models = require('../../../core/server/models');
const { hbs } = require('../../../core/frontend/services/handlebars');
const { settingsCache } = require('../../../core/frontend/services/proxy');
const recommendations = require('../../../core/frontend/helpers/recommendations');
const concat = require('../../../core/frontend/helpers/concat');
const readableUrl = require('../../../core/frontend/helpers/readable_url');
const logging = require('@tryghost/logging');

describe('e2e {{recommendations}} helper', function () {
  restoreHandlebarsAfterSuite();

  beforeAll(async function () {
    await testUtils.startGhost({ backend: true, frontend: false });
    hbs.express4({ partialsDir: [configUtils.config.get('paths').helperTemplates] });
    await promisify(hbs.cachePartials.bind(hbs))();
    hbs.registerHelper('readable_url', readableUrl);

    for (const [title, url] of [
      ['Wanted recommendation', 'https://wanted.example.com/'],
      ['Other recommendation', 'https://other.example.com/'],
    ]) {
      await models.Recommendation.add(
        { title, url, one_click_subscribe: false, created_at: new Date() },
        { context: { internal: true } },
      );
    }
  });

  beforeEach(function () {
    sinon
      .stub(settingsCache, 'get')
      .callThrough()
      .withArgs('recommendations_enabled')
      .returns(true);
  });

  afterEach(function () {
    sinon.restore();
  });

  it('renders the recommendations a filter built with concat names', async function () {
    const html = String(
      await recommendations({
        hash: { filter: concat('title:', "'Wanted recommendation'", { hash: {} }) },
        data: {},
      }),
    );

    assert.match(html, /Wanted recommendation/);
    assert.doesNotMatch(html, /Other recommendation/);
  });

  it('logs the cause, the resource and the filter of a filter it fails on', async function () {
    const error = sinon.stub(logging, 'error');

    await recommendations({ hash: { filter: 'title:' }, data: {} });

    sinon.assert.calledOnceWithMatch(error, sinon.match({ code: 'FILTER_SYNTAX' }), {
      helper: 'recommendations',
      resource: 'recommendations',
      filter: 'title:',
    });
  });
});
