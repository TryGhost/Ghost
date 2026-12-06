import assert from 'node:assert/strict';
import { emails } from '../../../core/server/api/endpoints/utils/serializers/output/schemas/api-contracts/admin';

const { agentProvider, fixtureManager } = require('../../utils/e2e-framework');

// Email records are strict objects, so parsing a response fails on any email field missing from
// the record
describe('Email fields in Admin API responses', function () {
  let agent: {
    get(path: string): any;
    loginAsOwner(): Promise<void>;
    useStaffTokenForOwner(): Promise<void>;
    useZapierAdminAPIKey(): Promise<void>;
  };

  beforeAll(async function () {
    agent = await agentProvider.getAdminAPIAgent();
    await fixtureManager.init(
      'posts',
      'newsletters',
      'members',
      'members:emails:failed',
      'users',
      'integrations',
      'api_keys',
    );
    await agent.loginAsOwner();
  });

  it('returns emails as their record declares, in every status', async function () {
    const { body } = await agent.get('emails/?limit=all').expectStatus(200);
    const statuses = new Set(body.emails.map((email: { status: string }) => email.status));

    assert(statuses.has('submitted') && statuses.has('failed'));
    emails.responses.browse.parse(body);
  });

  it('returns an email as its record declares', async function () {
    const { body } = await agent
      .get(`emails/${fixtureManager.get('emails', 0).id}/`)
      .expectStatus(200);

    emails.responses.read.parse(body);
  });

  it("returns a post's email as the email record declares", async function () {
    const { body } = await agent.get('posts/?include=email&limit=all').expectStatus(200);
    const sent = body.posts.filter((post: { email: unknown }) => post.email);

    assert(sent.length > 0);
    for (const post of sent) {
      emails.record.parse(post.email);
    }
  });

  // Both have unlimited scopes, so they hold email:read
  for (const [caller, use] of [
    ['a staff token', () => agent.useStaffTokenForOwner()],
    ['an integration key', () => agent.useZapierAdminAPIKey()],
  ] as const) {
    it(`returns ${caller} a sent post's whole email and its email_segment`, async function () {
      await use();
      const { body } = await agent.get('posts/?include=email&limit=all').expectStatus(200);
      const sent = body.posts.filter((post: { email: unknown }) => post.email);

      assert(sent.length > 0);
      for (const post of sent) {
        emails.record.parse(post.email);
        assert.equal(typeof post.email_segment, 'string');
      }
    });
  }
});
