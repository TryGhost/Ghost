import { afterEach, beforeAll, beforeEach, describe, it } from 'vitest';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import ObjectId from 'bson-objectid';
import { agentProvider, fixtureManager, mockManager } from '../../utils/e2e-framework';
import {
  setupAutomationsFixture,
  cleanupAutomationsFixture,
} from '../../utils/automations-fixtures';
const models = require('../../../core/server/models');

const newId = () => ObjectId().toHexString();

describe('Member automation enrollments API', function () {
  let agent: Awaited<ReturnType<typeof agentProvider.getAdminAPIAgent>>;
  let memberId: string;
  let automationIds: string[];
  const db = models.Base.knex;
  const timestamp = '2026-11-18 12:00:00';

  beforeAll(async function () {
    agent = await agentProvider.getAdminAPIAgent();
    await fixtureManager.init('users');
    await agent.loginAsOwner();
  });

  beforeEach(async function () {
    await setupAutomationsFixture();
    mockManager.mockLabsEnabled('automations');
    mockManager.mockLabsEnabled('automationsLeadMagnets');
    automationIds = (await db('automations').select('id')).map(({ id }: { id: string }) => id);
    memberId = newId();
    await db('members').insert({
      id: memberId,
      uuid: randomUUID(),
      transient_id: newId(),
      email: `${memberId}@example.com`,
      created_at: timestamp,
    });
  });

  afterEach(async function () {
    mockManager.restore();
    await cleanupAutomationsFixture();
    await db('members').where('id', memberId).del();
  });

  it('returned enrollment IDs in the HTTP response format', async function () {
    await db('automation_runs').insert({
      id: newId(),
      member_id: memberId,
      automation_id: automationIds[0],
      member_email: 'old@example.com',
      created_at: timestamp,
      updated_at: timestamp,
    });
    const { body } = await agent
      .get(`members/${memberId}/automation-enrollments`)
      .expectStatus(200);
    assert.deepEqual(body, { automation_enrollments: [{ automation_id: automationIds[0] }] });
  });

  it('required member read permission', async function () {
    await agent.loginAsAuthor();
    try {
      await agent.get(`members/${memberId}/automation-enrollments`).expectStatus(403);
    } finally {
      await agent.loginAsOwner();
    }
  });

  it('allowed reading recorded enrollments when Labs flags were disabled', async function () {
    mockManager.mockLabsDisabled('automations');
    mockManager.mockLabsDisabled('automationsLeadMagnets');
    const { body } = await agent
      .get(`members/${memberId}/automation-enrollments`)
      .expectStatus(200);
    assert.deepEqual(body, { automation_enrollments: [] });
  });
});
