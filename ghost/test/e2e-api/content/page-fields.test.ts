import assert from 'node:assert/strict';
import { pages } from '../../../core/server/api/endpoints/utils/serializers/output/schemas/api-contracts/content';

const { agentProvider, fixtureManager } = require('../../utils/e2e-framework');
const configUtils = require('../../utils/config-utils');

// Page records are strict objects, so parsing a response fails on any page field missing from the
// record
const query = (include: readonly string[], formats: readonly string[] = pages.FORMATS) =>
  `?formats=${formats.join(',')}${include.length ? `&include=${include.join(',')}` : ''}`;

describe('Page fields in Content API responses', function () {
  let agent: { get(path: string): any; authenticate(): Promise<void> };
  let queryParameterFiltering: unknown;

  beforeAll(async function () {
    // The host's query parameter allowlist would drop the includes
    queryParameterFiltering = configUtils.config.get('queryParameterFiltering:enabled');
    configUtils.set('queryParameterFiltering:enabled', false);
    agent = await agentProvider.getContentAPIAgent();
    await fixtureManager.init('owner:post', 'users', 'posts', 'api_keys');
    await agent.authenticate();
  });

  afterAll(function () {
    configUtils.set('queryParameterFiltering:enabled', queryParameterFiltering);
  });

  for (const include of [[], ...pages.INCLUDES.map((name) => [name]), [...pages.INCLUDES]]) {
    const named = include.length ? ` with ${include}` : '';

    it(`returns pages as their record declares${named}`, async function () {
      const { body } = await agent.get(`pages/${query(include)}`).expectStatus(200);

      assert(body.pages.length > 0);
      pages.responsesFor({ include }).browse.parse(body);
    });

    it(`returns a page as its record declares${named}`, async function () {
      const { body: browsed } = await agent.get('pages/?limit=1').expectStatus(200);
      const { body } = await agent
        .get(`pages/${browsed.pages[0].id}/${query(include)}`)
        .expectStatus(200);

      pages.responsesFor({ include }).read.parse(body);
    });
  }

  for (const format of pages.FORMATS) {
    it(`returns pages with the ${format} format as their record declares`, async function () {
      const { body } = await agent.get(`pages/${query([], [format])}`).expectStatus(200);

      assert(body.pages.some((page: object) => Object.hasOwn(page, format)));
      pages.responses.browse.parse(body);
    });
  }
});
