import assert from 'node:assert/strict';
import { agentProvider, fixtureManager, resetRateLimits } from '../../utils/e2e-framework';

const models = require('../../../core/server/models');

type Agent = Awaited<ReturnType<typeof agentProvider.getAdminAPIAgent>> & {
  [method: string]: any;
};

/** The site-wide stats routes, which checked `post:browse` before `stat:browse` was split out. */
const ROUTES = [
  'stats/top-posts-views/?date_from=2026-01-01&date_to=2026-01-02',
  'stats/top-content/',
  'stats/newsletter-stats/',
  'stats/newsletter-basic-stats/',
  'stats/newsletter-click-stats/',
  'stats/subscriber-count/',
];

/**
 * Who could read the site-wide stats when they checked `post:browse`, which is who may now. An
 * integration's key is also held to the Admin API's list of routes integrations may use, which
 * has no `/stats`.
 */
const CALLERS: Array<{ name: string; signIn(agent: Agent): Promise<void>; allowed: boolean }> = [
  { name: 'Owner', signIn: (agent) => agent.loginAsOwner(), allowed: true },
  { name: 'Administrator', signIn: (agent) => agent.loginAsAdmin(), allowed: true },
  { name: 'Editor', signIn: (agent) => agent.loginAsEditor(), allowed: true },
  {
    name: 'Super Editor',
    signIn: (agent) => agent.loginAs(null, null, 'superEditor'),
    allowed: true,
  },
  { name: 'Author', signIn: (agent) => agent.loginAsAuthor(), allowed: true },
  { name: 'Contributor', signIn: (agent) => agent.loginAsContributor(), allowed: true },
  { name: 'Admin Integration', signIn: (agent) => agent.useZapierAdminAPIKey(), allowed: false },
  {
    name: 'DB Backup Integration',
    signIn: (agent) => agent.useBackupAdminAPIKey(),
    allowed: false,
  },
  {
    name: 'Self-Serve Migration Integration',
    signIn: (agent) => agent.useSelfServeMigrationAdminAPIKey(),
    allowed: false,
  },
  {
    name: 'Scheduler Integration',
    async signIn(agent) {
      const integration = await models.Integration.findOne(
        { slug: 'ghost-scheduler' },
        { withRelated: 'api_keys' },
      );
      const key = integration.related('api_keys').first();
      await agent.useToken(key.get('id'), key.get('secret'));
    },
    allowed: false,
  },
];

describe('The stat:browse permission', function () {
  let agent: Agent;

  beforeAll(async function () {
    agent = (await agentProvider.getAdminAPIAgent()) as Agent;
    await fixtureManager.init('users', 'posts', 'integrations', 'api_keys');
  });

  for (const caller of CALLERS) {
    it(`lets ${caller.name} read the site-wide stats exactly as before`, async function () {
      // Each staff role signs in, and sign-ins are rate limited
      await resetRateLimits();
      await caller.signIn(agent);
      for (const path of ROUTES) {
        const response = await agent.get(path);
        assert.ok(
          response.statusCode < 400 || response.statusCode === 403,
          `${path} answered ${response.statusCode}: ${JSON.stringify(response.body)}`,
        );
        assert.equal(response.statusCode !== 403, caller.allowed, path);
      }
    });
  }
});
