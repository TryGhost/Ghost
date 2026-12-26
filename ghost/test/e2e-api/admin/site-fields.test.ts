import assert from 'node:assert/strict';
import { site } from '../../../core/server/api/endpoints/utils/serializers/output/schemas/api-contracts/admin';

const { agentProvider, configUtils } = require('../../utils/e2e-framework');

// The site record is a strict object, so parsing a response fails on any field missing from it
describe('Site fields in Admin and Members API responses', function () {
  let adminAgent: { get(path: string): any };
  let membersAgent: { get(path: string): any };

  beforeAll(async function () {
    adminAgent = await agentProvider.getAdminAPIAgent();
    membersAgent = await agentProvider.getMembersAPIAgent();
  });

  afterEach(async function () {
    await configUtils.restore();
  });

  for (const sentry of [false, true]) {
    const named = sentry ? ' with Sentry set up' : '';

    it(`returns the site as its record declares${named}`, async function () {
      if (sentry) {
        configUtils.set('client_sentry', { dsn: 'https://key@sentry.example.com/1' });
      }

      const responses = [
        await adminAgent.get('site/').expectStatus(200),
        await membersAgent.get('api/site/').expectStatus(200),
      ];

      for (const { body } of responses) {
        assert.equal('sentry_dsn' in body.site, sentry);
        site.responses.read.parse(body);
      }
    });
  }
});
