import { beforeAll } from 'vitest';

const { agentProvider } = require('../utils/e2e-framework');

// Ghost ignores the Accept-Version header: a request for a route that doesn't exist gets a 404,
// whatever version it asks for, never a version-mismatch error.
describe('Unknown API routes', function () {
  let agents: any;

  beforeAll(async function () {
    agents = await agentProvider.getAgentsForMembers();
  });

  it('404s on the Content API for a version behind Ghost', async function () {
    await agents.contentAPIAgent
      .get('does-not-exist/')
      .header('Accept-Version', 'v1.0')
      .expectStatus(404);
  });

  it('404s on the Admin API for a version ahead of Ghost', async function () {
    await agents.adminAgent
      .get('does-not-exist/')
      .header('Accept-Version', 'v999.0')
      .expectStatus(404);
  });

  it('404s on the Members API for a value that is not a version', async function () {
    await agents.membersAgent
      .get('api/does-not-exist/')
      .header('Accept-Version', 'not-a-version')
      .expectStatus(404);
  });
});
