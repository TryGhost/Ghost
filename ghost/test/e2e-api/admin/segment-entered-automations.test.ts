import assert from 'node:assert/strict';
import sinon from 'sinon';
import ObjectId from 'bson-objectid';
import { StartAutomationsPollEvent } from '../../../core/server/services/automations/events/start-automations-poll-event';

// Required rather than imported, so the test shares the module instances Ghost boots with.
const DomainEvents: typeof import('@tryghost/domain-events').default = require('@tryghost/domain-events');
const {
  knex,
}: typeof import('../../../core/server/data/db') = require('../../../core/server/data/db');
const labs = require('../../../core/shared/labs');
const { agentProvider, fixtureManager } = require('../../utils/e2e-framework');
const automationsApi: typeof import('../../../core/server/services/automations/automations-api') = require('../../../core/server/services/automations/automations-api');
const segments: typeof import('../../../core/server/services/segments') = require('../../../core/server/services/segments');
const { getInstance: getJobsService } = require('../../../core/server/services/jobs-service');
const {
  AutomationsSegmentEnteredCheckJob,
}: typeof import('../../../core/server/services/automations/jobs/automations-segment-entered-check-job') = require('../../../core/server/services/automations/jobs/automations-segment-entered-check-job');

type Member = { id: string; email: string };
type AutomationFixture = {
  automationId: string;
  actionId: string;
};

describe('Segment-entered automation enrollment', function () {
  let agent: Awaited<ReturnType<typeof agentProvider.getAdminAPIAgent>>;
  let automations: AutomationFixture[];
  let segmentIds: string[];
  let isSet: sinon.SinonStub;

  beforeAll(async function () {
    agent = await agentProvider.getAdminAPIAgent();
    await fixtureManager.init('newsletters', 'members:newsletters', 'integrations', 'api_keys');
    await agent.loginAsOwner();
  });

  beforeEach(function () {
    automations = [];
    segmentIds = [];
    isSet = sinon.stub(labs, 'isSet').callThrough();
    isSet.withArgs('automations').returns(true);
    isSet.withArgs('automationsSegments').returns(true);
  });

  afterEach(async function () {
    try {
      await DomainEvents.allSettled();
      await knex.transaction(async (trx) => {
        const automationIds = automations.map((automation) => automation.automationId);
        const actionIds = automations.map((automation) => automation.actionId);
        const runIds = await trx('automation_runs')
          .whereIn('automation_id', automationIds)
          .pluck('id');
        await trx('automation_run_steps').whereIn('automation_run_id', runIds).del();
        await trx('automation_runs').whereIn('automation_id', automationIds).del();
        await trx('automation_action_revisions').whereIn('action_id', actionIds).del();
        await trx('automation_actions').whereIn('id', actionIds).del();
        await trx('automation_trigger_rules').whereIn('automation_id', automationIds).del();
        await trx('automations').whereIn('id', automationIds).del();
        await trx('segments').whereIn('id', segmentIds).del();
      });
    } finally {
      sinon.restore();
    }
  });

  async function createSegment(name: string, filter: string): Promise<string> {
    const { body } = await agent
      .post('/segments/')
      .body({ segments: [{ name, filter }] })
      .expectStatus(201);
    const { id } = body.segments[0];
    segmentIds.push(id);
    return id;
  }

  async function createAutomation(
    segmentId: string,
    status: 'active' | 'inactive' = 'active',
  ): Promise<AutomationFixture> {
    const { body } = await agent
      .post('/automations/')
      .body({
        automations: [
          {
            name: `Segment automation ${ObjectId().toHexString()}`,
            description: '',
            status,
            actions: [{ id: ObjectId().toHexString(), type: 'wait', data: { wait_hours: 24 } }],
            edges: [],
            trigger_rules: [
              {
                trigger_type: 'segment_entered',
                segment_id: segmentId,
                scope: null,
                product_id: null,
                direction: null,
              },
            ],
          },
        ],
      })
      .expectStatus(201);
    const automation = body.automations[0];
    const fixture = { automationId: automation.id, actionId: automation.actions[0].id };
    automations.push(fixture);
    return fixture;
  }

  async function addMember(email: string, labels: { name: string }[] = []): Promise<Member> {
    const { body } = await agent
      .post('/members/')
      .body({ members: [{ email, labels }] })
      .expectStatus(201);
    await DomainEvents.allSettled();
    return { id: body.members[0].id, email: body.members[0].email };
  }

  async function enterMembersIntoSegmentAutomations() {
    await automationsApi.enterMembersIntoSegmentAutomations(
      async (segmentId) => (await segments.default.service.members(segmentId)).memberIds,
    );
    await DomainEvents.allSettled();
  }

  async function getEnrolledMembers(automation: AutomationFixture): Promise<Member[]> {
    const runs = await knex('automation_runs')
      .where('automation_id', automation.automationId)
      .orderBy('member_id');
    return runs.map((run) => ({ id: run.member_id, email: run.member_email }));
  }

  const sortById = (members: Member[]) => [...members].sort((a, b) => a.id.localeCompare(b.id));

  it('enrolls each member in the segment once, including members who join later', async function () {
    const segmentId = await createSegment('Segment VIPs', 'label:[segment-vip]');
    const automation = await createAutomation(segmentId);
    const first = await addMember('segment-vip-1@example.com', [{ name: 'segment-vip' }]);
    await addMember('segment-outsider@example.com');

    await enterMembersIntoSegmentAutomations();
    assert.deepEqual(await getEnrolledMembers(automation), [first]);

    const second = await addMember('segment-vip-2@example.com', [{ name: 'segment-vip' }]);
    await enterMembersIntoSegmentAutomations();

    assert.deepEqual(await getEnrolledMembers(automation), sortById([first, second]));
  });

  it('enrolls the members of a segment when the automations-segment-entered-check job runs', async function () {
    const segmentId = await createSegment('Job segment', 'label:[segment-job]');
    const automation = await createAutomation(segmentId);
    const member = await addMember('segment-job@example.com', [{ name: 'segment-job' }]);

    await getJobsService().dispatch(new AutomationsSegmentEnteredCheckJob());
    await vi.waitFor(
      async () => {
        assert.deepEqual(await getEnrolledMembers(automation), [member]);
      },
      { timeout: 10_000 },
    );
  });

  it('exits members who leave the segment and continues members who still match', async function () {
    const segmentId = await createSegment('Renewal segment', 'label:[segment-renewal]');
    const automation = await createAutomation(segmentId);
    const labels = [{ name: 'segment-renewal' }];
    const leaving = await addMember('segment-leaving@example.com', labels);
    const staying = await addMember('segment-staying@example.com', labels);
    await enterMembersIntoSegmentAutomations();

    const runs = await knex('automation_runs').where('automation_id', automation.automationId);
    assert.deepEqual(runs.map((run) => run.member_id).sort(), [leaving.id, staying.id].sort());
    const steps = knex('automation_run_steps').whereIn(
      'automation_run_id',
      runs.map((run) => run.id),
    );
    assert.deepEqual(await steps.clone().pluck('status'), ['pending', 'pending']);

    await agent
      .put(`/members/${leaving.id}/`)
      .body({ members: [{ labels: [] }] })
      .expectStatus(200);
    await DomainEvents.allSettled();
    await steps.clone().update({ ready_at: new Date(Date.now() - 1000) });

    DomainEvents.dispatch(StartAutomationsPollEvent.create());
    await DomainEvents.allSettled();

    const statusesByMember = await steps
      .join('automation_runs', 'automation_runs.id', 'automation_run_steps.automation_run_id')
      .select('automation_runs.member_id', 'automation_run_steps.status');
    assert.deepEqual(
      Object.fromEntries(statusesByMember.map((row) => [row.member_id, row.status])),
      { [leaving.id]: 'member left segment', [staying.id]: 'finished' },
    );
  });
});
