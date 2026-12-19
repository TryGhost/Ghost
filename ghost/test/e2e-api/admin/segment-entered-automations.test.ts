import assert from 'node:assert/strict';
import sinon from 'sinon';
import ObjectId from 'bson-objectid';

// Required rather than imported, so the test shares the module instances Ghost boots with.
const DomainEvents: typeof import('@tryghost/domain-events').default = require('@tryghost/domain-events');
const {
  knex,
}: typeof import('../../../core/server/data/db') = require('../../../core/server/data/db');
const labs = require('../../../core/shared/labs');
const { agentProvider, fixtureManager } = require('../../utils/e2e-framework');
const automationsApi: typeof import('../../../core/server/services/automations/automations-api') = require('../../../core/server/services/automations/automations-api');
const {
  StartAutomationsPollEvent,
}: typeof import('../../../core/server/services/automations/events/start-automations-poll-event') = require('../../../core/server/services/automations/events/start-automations-poll-event');
const models = require('../../../core/server/models');
const {
  getSignedAdminToken,
}: typeof import('../../../core/server/adapters/scheduling/utils') = require('../../../core/server/adapters/scheduling/utils');
const {
  automationsService,
}: typeof import('../../../core/server/services/automations') = require('../../../core/server/services/automations');
const segments: typeof import('../../../core/server/services/segments') = require('../../../core/server/services/segments');
const logging = require('@tryghost/logging');
const { getInstance: getJobsService } = require('../../../core/server/services/jobs-service');
const {
  SegmentEnteredCheckJob,
}: typeof import('../../../core/server/services/automations/jobs/segment-entered-check-job') = require('../../../core/server/services/automations/jobs/segment-entered-check-job');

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
  let requestCheckIfPublished: sinon.SinonStub;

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
    // Publishing an automation checks segments in the background. Most tests run the check
    // themselves, so they stop that one from enrolling members at an unknown time.
    requestCheckIfPublished = sinon
      .stub(automationsService, 'requestSegmentEnteredCheckIfPublished')
      .resolves();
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

  // Runs due steps the way the scheduler's poll callback does, through the poll Ghost booted with.
  async function runDueSteps() {
    DomainEvents.dispatch(StartAutomationsPollEvent.create());
    await DomainEvents.allSettled();
  }

  async function makeStepsDue(runId: string) {
    await knex('automation_run_steps')
      .where('automation_run_id', runId)
      .update({ ready_at: new Date(Date.now() - 1000) });
  }

  async function waitForSegmentCheckJob(info: sinon.SinonSpy) {
    await vi.waitFor(
      () => {
        assert.ok(
          info
            .getCalls()
            .some(
              (call) =>
                call.args[0]?.system?.event === 'job.completed' &&
                call.args[0]?.system?.job_type === 'segment-entered-check',
            ),
        );
      },
      { timeout: 10_000 },
    );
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

  it('enrolls the members of a segment when the segment-entered-check job runs', async function () {
    const info = sinon.spy(logging, 'info');
    const segmentId = await createSegment('Job segment', 'label:[segment-job]');
    const automation = await createAutomation(segmentId);
    const member = await addMember('segment-job@example.com', [{ name: 'segment-job' }]);

    await getJobsService().dispatch(new SegmentEnteredCheckJob());
    await waitForSegmentCheckJob(info);

    assert.deepEqual(await getEnrolledMembers(automation), [member]);
  });

  it('enrolls the members of a segment when the scheduler calls the segment check', async function () {
    const info = sinon.spy(logging, 'info');
    const segmentId = await createSegment('Scheduler segment', 'label:[segment-scheduler]');
    const automation = await createAutomation(segmentId);
    const member = await addMember('segment-scheduler@example.com', [
      { name: 'segment-scheduler' },
    ]);
    const schedulerKey = await models.Integration.getApiKeyBySlug('ghost-scheduler', 'admin');
    const token = getSignedAdminToken({
      publishedAt: new Date().toISOString(),
      apiUrl: '/admin/',
      key: schedulerKey,
    });

    await agent.put(`/automations/check_segments/?token=${token}`).expectStatus(204);
    await waitForSegmentCheckJob(info);

    assert.deepEqual(await getEnrolledMembers(automation), [member]);
  });

  it('checks the segment when an automation is published', async function () {
    requestCheckIfPublished.callThrough();
    const info = sinon.spy(logging, 'info');
    const segmentId = await createSegment('Published segment', 'label:[segment-published]');
    const member = await addMember('segment-published@example.com', [
      { name: 'segment-published' },
    ]);

    const automation = await createAutomation(segmentId);
    await waitForSegmentCheckJob(info);

    assert.deepEqual(await getEnrolledMembers(automation), [member]);
  });

  it('checks the segment when a draft automation is published', async function () {
    requestCheckIfPublished.callThrough();
    const segmentId = await createSegment('Draft segment', 'label:[segment-draft]');
    const member = await addMember('segment-draft@example.com', [{ name: 'segment-draft' }]);
    const automation = await createAutomation(segmentId, 'inactive');
    const { body } = await agent.get(`/automations/${automation.automationId}/`).expectStatus(200);
    const { actions, edges } = body.automations[0];

    const info = sinon.spy(logging, 'info');
    await agent
      .put(`/automations/${automation.automationId}/`)
      .body({ automations: [{ status: 'active', actions, edges }] })
      .expectStatus(200);
    await waitForSegmentCheckJob(info);

    assert.deepEqual(await getEnrolledMembers(automation), [member]);
  });

  it('does not check the segment when an automation is saved as a draft', async function () {
    requestCheckIfPublished.callThrough();
    const requestCheck = sinon.stub(automationsService, 'requestSegmentEnteredCheck').resolves();
    const segmentId = await createSegment('Unpublished segment', 'label:[segment-unpublished]');

    await createAutomation(segmentId, 'inactive');

    sinon.assert.notCalled(requestCheck);
  });

  it('does not enroll members in inactive automations', async function () {
    const segmentId = await createSegment('Inactive segment', 'label:[segment-inactive]');
    const automation = await createAutomation(segmentId, 'inactive');
    await addMember('segment-inactive@example.com', [{ name: 'segment-inactive' }]);

    await enterMembersIntoSegmentAutomations();

    assert.deepEqual(await getEnrolledMembers(automation), []);
  });

  it('does nothing while the automationsSegments flag is off', async function () {
    const segmentId = await createSegment('Flagged segment', 'label:[segment-flagged]');
    const automation = await createAutomation(segmentId);
    await addMember('segment-flagged@example.com', [{ name: 'segment-flagged' }]);

    isSet.withArgs('automationsSegments').returns(false);
    await enterMembersIntoSegmentAutomations();

    assert.deepEqual(await getEnrolledMembers(automation), []);
  });

  it('stops the run when the member leaves the segment', async function () {
    const segmentId = await createSegment('Leaving segment', 'label:[segment-leaving]');
    const automation = await createAutomation(segmentId);
    const member = await addMember('segment-leaving@example.com', [{ name: 'segment-leaving' }]);
    await enterMembersIntoSegmentAutomations();
    const [run] = await knex('automation_runs').where('automation_id', automation.automationId);
    assert.ok(run);

    await agent
      .put(`/members/${member.id}/`)
      .body({ members: [{ labels: [] }] })
      .expectStatus(200);
    await makeStepsDue(run.id);

    await runDueSteps();

    const steps = await knex('automation_run_steps').where('automation_run_id', run.id);
    assert.deepEqual(
      steps.map((step) => step.status),
      ['member left segment'],
    );
  });

  it('continues the run while the member stays in the segment', async function () {
    const segmentId = await createSegment('Staying segment', 'label:[segment-staying]');
    const automation = await createAutomation(segmentId);
    await addMember('segment-staying@example.com', [{ name: 'segment-staying' }]);
    await enterMembersIntoSegmentAutomations();
    const [run] = await knex('automation_runs').where('automation_id', automation.automationId);
    assert.ok(run);
    await makeStepsDue(run.id);

    await runDueSteps();

    const steps = await knex('automation_run_steps').where('automation_run_id', run.id);
    assert.deepEqual(
      steps.map((step) => step.status),
      ['finished'],
    );
  });
});
