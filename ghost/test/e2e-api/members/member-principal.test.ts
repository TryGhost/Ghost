import assert from 'node:assert/strict';
import { afterEach, beforeAll, beforeEach } from 'vitest';

const settingsCache = require('../../../core/shared/settings-cache');
const { agentProvider, fixtureManager } = require('../../utils/e2e-framework');

const MEMBER_EMAIL = 'member1@test.com';
const ANNOUNCEMENT_SETTINGS = ['announcement_content', 'announcement_visibility'];

describe('Members API with a member session', function () {
  let membersAgent: any;
  let signedIn: any;
  let savedSettings: [string, unknown][];

  beforeAll(async function () {
    membersAgent = await agentProvider.getMembersAPIAgent();
    await fixtureManager.init('members');
    signedIn = membersAgent.duplicate();
    await signedIn.loginAs(MEMBER_EMAIL);
  });

  beforeEach(function () {
    savedSettings = ANNOUNCEMENT_SETTINGS.map((key) => [
      key,
      settingsCache.get(key, { resolve: false }),
    ]);
  });

  afterEach(function () {
    for (const [key, entry] of savedSettings) {
      settingsCache.set(key, entry);
    }
  });

  it('reads the signed-in member', async function () {
    const { body } = await signedIn.get('/api/member/').expectStatus(200);

    assert.equal(body.email, MEMBER_EMAIL);
  });

  it('lets the signed-in member edit their own record', async function () {
    await signedIn.put('/api/member/').body({ name: 'Principal Egg' }).expectStatus(200);

    const { body } = await signedIn.get('/api/member/').expectStatus(200);
    assert.equal(body.name, 'Principal Egg');
  });

  it('offers the signed-in member the fields to fill in', async function () {
    const { body } = await signedIn.get('/api/member/metafields/custom/').expectStatus(200);

    assert.deepEqual(body.members_metafields, []);
  });

  it('shows the signed-in member an announcement for free members', async function () {
    settingsCache.set('announcement_content', { value: '<p>For free members</p>' });
    settingsCache.set('announcement_visibility', { value: ['free_members'] });

    const { body: member } = await signedIn.get('/api/announcement/').expectStatus(200);
    const { body: visitor } = await membersAgent
      .duplicate()
      .get('/api/announcement/')
      .expectStatus(200);

    assert.equal(member.announcement[0].announcement, '<p>For free members</p>');
    assert.equal(visitor.announcement[0].announcement, undefined);
  });

  it('answers nobody signed in with nothing, as before', async function () {
    const { statusCode, text } = await membersAgent.duplicate().get('/api/member/');

    assert.equal(statusCode, 204);
    assert.equal(text, '');
  });
});
