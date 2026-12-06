import assert from 'node:assert/strict';
import { newsletters } from '../../../core/server/api/endpoints/utils/serializers/output/schemas/api-contracts/admin';
import { generateTestAppKeys } from '../../utils/app-identity';
import { insertTestInstallation, issueTestAppToken } from '../../utils/app-installations';
import { agentProvider, fixtureManager } from '../../utils/e2e-framework';

const models = require('../../../core/server/models');
const configUtils = require('../../utils/config-utils');

// Apps get tokens from Better Auth's OAuth provider, so they work only under its engine
const isBetterAuth = configUtils.config.get('auth:engine') === 'better-auth';

type Agent = Awaited<ReturnType<typeof agentProvider.getAdminAPIAgent>> & {
  [method: string]: any;
};

// An app holding a field's scope receives the field, and an app without it never receives it
describe.skipIf(!isBetterAuth)('What an app reads depends on its scopes', function () {
  let agent: Agent;
  const knex = () => models.Base.knex;

  beforeAll(async function () {
    agent = (await agentProvider.getAdminAPIAgent()) as Agent;
    await fixtureManager.init('users', 'newsletters', 'members');
  });

  afterAll(async function () {
    await knex()('oauth_access_tokens').del();
    await knex()('oauth_clients').del();
    await knex()('app_installation_manifests').del();
    await knex()('app_installations').del();
    await knex()('user_sessions').del();
  });

  async function getAs(scopes: string[], path: string) {
    const keys = await generateTestAppKeys();
    const installationId = await insertTestInstallation(knex(), { scopes, keys });
    const { token } = await issueTestAppToken(knex(), {
      installationId,
      userId: fixtureManager.get('users', 0).id,
      clientScopes: scopes,
    });
    agent.clearCookies();
    const { body } = await agent
      .get(path)
      .header('Authorization', `Bearer ${token}`)
      .expectStatus(200);
    return body;
  }

  it("returns a newsletter's member counts only to an app holding post:read_stats", async function () {
    const path = `newsletters/?include=${newsletters.INCLUDES}`;
    const lacking = (await getAs(['newsletter:browse'], path)).newsletters;
    const held = (await getAs(['newsletter:browse', 'post:read_stats'], path)).newsletters;

    assert(lacking.length > 0);
    for (const newsletter of lacking) {
      assert.deepEqual(Object.keys(newsletter.count), ['posts']);
    }
    for (const newsletter of held) {
      assert.deepEqual(Object.keys(newsletter.count).sort(), [
        'active_members',
        'members',
        'posts',
      ]);
    }
  });
});
