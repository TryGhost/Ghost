import { slugs } from '../../../core/server/api/endpoints/utils/serializers/output/schemas/api-contracts/admin';

const { agentProvider, fixtureManager } = require('../../utils/e2e-framework');

// The slug record is a strict object, so parsing a response fails on any field missing from it
describe('Slug fields in Admin API responses', function () {
  let agent: { get(path: string): any; loginAsOwner(): Promise<void> };

  beforeAll(async function () {
    agent = await agentProvider.getAdminAPIAgent();
    await fixtureManager.init();
    await agent.loginAsOwner();
  });

  it('returns a generated slug as its record declares', async function () {
    const { body } = await agent.get('slugs/post/a post title/').expectStatus(200);

    slugs.responses.generate.parse(body);
  });
});
