import assert from 'node:assert/strict';
import { newsletters } from '../../../core/server/api/endpoints/utils/serializers/output/schemas/api-contracts/content';

const { agentProvider, fixtureManager } = require('../../utils/e2e-framework');

// Newsletter records are strict objects, so parsing a response fails on any newsletter field
// missing from the record
describe('Newsletter fields in Content API responses', function () {
  let agent: { get(path: string): any; authenticate(): Promise<void> };

  beforeAll(async function () {
    agent = await agentProvider.getContentAPIAgent();
    await fixtureManager.init('api_keys', 'newsletters');
    await agent.authenticate();
  });

  it('returns newsletters as their record declares', async function () {
    const { body } = await agent.get('newsletters/').expectStatus(200);

    assert(body.newsletters.length > 1);
    newsletters.responses.browse.parse(body);
  });
});
