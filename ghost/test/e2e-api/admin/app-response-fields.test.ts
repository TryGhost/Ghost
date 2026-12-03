import assert from 'node:assert/strict';
import {
  tags,
  tiers,
} from '../../../core/server/api/endpoints/utils/serializers/output/schemas/api-contracts/admin';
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

// Records and envelopes are strict objects, so parsing fails on any field an app should not receive
describe.skipIf(!isBetterAuth)('Response fields for an app acting for the Owner', function () {
  let agent: Agent;
  const knex = () => models.Base.knex;

  beforeAll(async function () {
    agent = (await agentProvider.getAdminAPIAgent()) as Agent;
    await fixtureManager.init('users', 'posts', 'members');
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

  it('returns tags as the Admin API tag record', async function () {
    const body = await getAs(['tag:browse'], 'tags/?include=count.posts');

    tags.responsesFor({ include: ['count.posts'] }).browse.parse(body);
  });

  it('returns tiers as the tier record', async function () {
    const body = await getAs(['product:browse'], 'tiers/?include=requirements');

    assert(body.tiers.length > 1);
    tiers.responsesFor({ include: ['requirements'] }).browse.parse(body);
  });
});
