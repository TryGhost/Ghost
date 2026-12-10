import assert from 'node:assert/strict';
import { newsletters } from '../../../core/server/api/endpoints/utils/serializers/output/schemas/api-contracts/admin';

const {
  agentProvider,
  configUtils,
  fixtureManager,
  mockManager,
} = require('../../utils/e2e-framework');
const models = require('../../../core/server/models');

type Agent = {
  get(path: string): any;
  post(path: string): any;
  put(path: string): any;
  loginAsOwner(): Promise<void>;
};

// Newsletter records are strict objects, so parsing a response fails on any newsletter field
// missing from the record
const query = (include: readonly string[]) =>
  include.length ? `?include=${include.join(',')}` : '';

describe('Newsletter fields in Admin API responses', function () {
  let agent: Agent;

  beforeAll(async function () {
    agent = await agentProvider.getAdminAPIAgent();
    await fixtureManager.init('newsletters', 'members:newsletters', 'posts');
    await agent.loginAsOwner();
  });

  afterEach(function () {
    mockManager.restore();
    configUtils.restore();
  });

  for (const include of [
    [],
    ...newsletters.INCLUDES.map((name) => [name]),
    [...newsletters.INCLUDES],
  ]) {
    const named = include.length ? ` with ${include}` : '';

    it(`returns newsletters as their record declares${named}`, async function () {
      const { body } = await agent.get(`newsletters/${query(include)}`).expectStatus(200);

      assert(body.newsletters.length > 1);
      newsletters.responsesFor({ include }).browse.parse(body);
    });

    it(`returns a newsletter as its record declares${named}`, async function () {
      const { id } = fixtureManager.get('newsletters', 0);
      const { body } = await agent.get(`newsletters/${id}/${query(include)}`).expectStatus(200);

      newsletters.responsesFor({ include }).read.parse(body);
    });
  }

  it('returns an added newsletter with the members it opted in as its record declares', async function () {
    const { body } = await agent
      .post('newsletters/?opt_in_existing=true')
      .body({ newsletters: [{ name: 'Every member' }] })
      .expectStatus(201);

    assert.equal(typeof body.meta.opted_in_member_count, 'number');
    newsletters.responses.add.parse(body);
  });

  it('returns an edited newsletter with the emails it sent to verify as its record declares', async function () {
    mockManager.mockMail();
    configUtils.set('hostSettings:managedEmail:enabled', true);
    configUtils.set('hostSettings:managedEmail:sendingDomain', null);
    configUtils.set('mail:from', 'default@email.com');

    const { id } = fixtureManager.get('newsletters', 0);
    const { body } = await agent
      .put(`newsletters/${id}/`)
      .body({ newsletters: [{ sender_reply_to: 'hello@acme.com' }] })
      .expectStatus(200);

    assert.deepEqual(body.meta.sent_email_verification, ['sender_reply_to']);
    newsletters.responses.edit.parse(body);
  });

  it("returns a post's newsletter as the newsletter record declares", async function () {
    const post = fixtureManager.get('posts', 0);
    await models.Base.knex('posts')
      .where('id', post.id)
      .update({ newsletter_id: fixtureManager.get('newsletters', 0).id });

    const { body } = await agent.get(`posts/${post.id}/?include=newsletter`).expectStatus(200);

    newsletters.record.parse(body.posts[0].newsletter);
  });
});
