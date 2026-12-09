import type { AutomationTriggerRuleDefinition } from '../../../core/server/services/automations/trigger-rules';
import { createRequire } from 'node:module';
import got, { type ExtendOptions, type Got } from 'got';
import logging from '@tryghost/logging';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import sinon from 'sinon';
import nock from 'nock';
// @ts-expect-error Module has no type declarations.
import TinybirdServiceWrapper from '../../../core/server/services/tinybird';
import settingsCache from '../../../core/shared/settings-cache';
import configUtils from '../../utils/config-utils';
import domainEvents from '@tryghost/domain-events';
import ObjectId from 'bson-objectid';
// @ts-expect-error Module has no type declarations.
import models from '../../../core/server/models';
// @ts-expect-error Module has no type declarations.
import mailService from '../../../core/server/lib/mail';
import { getSignedAdminToken } from '../../../core/server/adapters/scheduling/utils';
import { MEMBER_WELCOME_EMAIL_SLUGS } from '../../../core/server/services/member-welcome-emails/constants';
import {
  agentProvider,
  fixtureManager,
  mockManager,
  matchers,
  assertions,
} from '../../utils/e2e-framework';
import {
  cleanupAutomationsFixture,
  EMPTY_EMAIL_LEXICAL,
  NON_EMPTY_EMAIL_LEXICAL,
  setupAutomationsFixture,
  TEST_EMAIL_DESIGN_SETTING_ID,
} from '../../utils/automations-fixtures';
// Native constructor must match event instances emitted by CommonJS server modules.
const {
  StartAutomationsPollEvent,
}: typeof import('../../../core/server/services/automations/events/start-automations-poll-event') =
  createRequire(__filename)(
    '../../../core/server/services/automations/events/start-automations-poll-event',
  );

// Native instance must match the one the server's CommonJS modules use.
const { automationsService }: typeof import('../../../core/server/services/automations') =
  createRequire(__filename)('../../../core/server/services/automations');

type AutomationAction = {
  id: string;
  type: string;
  data: Record<string, unknown>;
  stats: { email_clicked_count: number; email_sent_count: number; email_opened_count: number };
};

type Automation = {
  id: string;
  updated_at: string;
  name: string;
  slug: string;
  status: string;
  description: string | null;
  trigger_rules: AutomationTriggerRuleDefinition[];
  edges: { source_action_id: string; target_action_id: string }[];
  actions: AutomationAction[];
  stats: {
    last_run_created_at: string | null;
    total_run_count: number;
    in_progress_run_count: number;
  };
};

type ApiResponse = {
  headers: Record<string, string | undefined>;
  body: {
    automations: Automation[];
    automation_email_previews: { subject: string; html: string; plaintext: string }[];
    errors: { id: string; property: string; context: string }[];
  };
};

type ApiRequest = Promise<ApiResponse> & {
  body(payload: object): ApiRequest;
  expect(callback: (response: ApiResponse) => void): ApiRequest;
  expectStatus(status: number): ApiRequest;
  expectEmptyBody(): ApiRequest;
  matchHeaderSnapshot(match?: object): ApiRequest;
  matchBodySnapshot(match?: object): ApiRequest;
};

type AdminAgent = {
  get(url: string): ApiRequest;
  post(url: string): ApiRequest;
  put(url: string): ApiRequest;
  delete(url: string): ApiRequest;
  useStaffTokenForOwner(): Promise<void>;
  useStaffTokenForAdmin(): Promise<void>;
  useStaffTokenForEditor(): Promise<void>;
  useStaffTokenForAuthor(): Promise<void>;
  useStaffTokenForContributor(): Promise<void>;
  useZapierAdminAPIKey(): Promise<void>;
  resetAuthentication(): void;
  loginAsOwner(): Promise<void>;
};

const { anyContentVersion, anyEtag, anyErrorId, anyISODateTime, anyObjectId } = matchers;
const { cacheInvalidateHeaderNotSet } = assertions;

const findAutomation = (automations: Automation[], id: string): Automation => {
  const automation = automations.find((item) => item.id === id);
  assert.ok(automation);
  return automation;
};

const hashRedirectDestination = (url: string) => createHash('sha256').update(url).digest();

const matchAutomationBase = () => ({
  id: anyObjectId,
  created_at: anyISODateTime,
  updated_at: anyISODateTime,
});

const matchAutomationSummary = () => ({
  ...matchAutomationBase(),
});

const matchAutomation = () => ({
  ...matchAutomationBase(),
  actions: [
    {
      id: anyObjectId,
    },
    {
      id: anyObjectId,
      data: {
        email_design_setting_id: anyObjectId,
      },
    },
    {
      id: anyObjectId,
    },
    {
      id: anyObjectId,
      data: {
        email_design_setting_id: anyObjectId,
      },
    },
  ],
  edges: Array.from({ length: 3 }, () => ({
    source_action_id: anyObjectId,
    target_action_id: anyObjectId,
  })),
});

const matchPagination = () => ({
  page: 1,
  pages: 1,
  limit: 'all',
  total: 2,
  prev: null,
  next: null,
});

const buildWaitAction = () => ({
  id: ObjectId().toHexString(),
  type: 'wait',
  data: {
    wait_hours: 24,
  },
});

const buildLinearEdges = (actions: { id: string }[]) =>
  actions.slice(1).map((action, index) => ({
    source_action_id: actions[index].id,
    target_action_id: action.id,
  }));

const buildSendEmailAction = (dataOverrides: Record<string, unknown> = {}) => ({
  id: ObjectId().toHexString(),
  type: 'send_email',
  data: {
    email_subject: 'Welcome',
    email_lexical: NON_EMPTY_EMAIL_LEXICAL,
    email_design_setting_id: TEST_EMAIL_DESIGN_SETTING_ID,
    ...dataOverrides,
  },
});

describe('Automations API', function () {
  let agent: AdminAgent;
  let schedulerKey: { id: string; secret: string };
  let schedulerToken: string;

  beforeAll(async function () {
    agent = await agentProvider.getAdminAPIAgent();
    await fixtureManager.init('users', 'integrations', 'api_keys', 'members');
    await agent.loginAsOwner();

    schedulerKey = await models.Integration.getApiKeyBySlug('ghost-scheduler', 'admin');

    schedulerToken = getSignedAdminToken({
      publishedAt: new Date().toISOString(),
      apiUrl: '/admin/',
      key: schedulerKey,
    });
  });

  beforeEach(async function () {
    mockManager.mockLabsEnabled('automationsLeadMagnets');
    // Publishing a segment automation checks the segment in the background, which would enroll
    // members while each test cleans up. segment-entered-automations.test.ts covers that check.
    sinon.stub(automationsService, 'requestSegmentEnteredCheckIfPublished').resolves();
    await setupAutomationsFixture();
  });

  afterEach(async function () {
    mockManager.restore();
    sinon.restore();
    await cleanupAutomationsFixture();
  });

  describe('add', function () {
    const actions = [buildWaitAction(), buildSendEmailAction()];
    const payload = {
      status: 'active',
      actions,
      edges: buildLinearEdges(actions),
      name: 'Created automation',
      description: 'Welcome selected members',
      trigger_rules: [
        { trigger_type: 'free_signup', scope: null, product_id: null, direction: null },
      ],
    };
    const tierIds = [ObjectId().toHexString(), ObjectId().toHexString()];
    const labelIds = [ObjectId().toHexString(), ObjectId().toHexString()];
    const labelRules = (label_id: string) => [
      { trigger_type: 'label_added', label_id, scope: null, product_id: null, direction: null },
    ];
    const segmentIds = [ObjectId().toHexString(), ObjectId().toHexString()];
    const segmentRules = (segment_id: string) => [
      {
        trigger_type: 'segment_entered',
        segment_id,
        scope: null,
        product_id: null,
        direction: null,
      },
    ];

    beforeEach(async function () {
      mockManager.mockLabsEnabled('automations');
      mockManager.mockLabsEnabled('automationsSegments');
      await models.Base.knex('labels').insert(
        labelIds.map((id) => ({ id, name: id, slug: id, created_at: new Date() })),
      );
      await models.Base.knex('segments').insert(
        segmentIds.map((id, index) => ({
          id,
          name: id,
          slug: `segment-${id}`,
          filter: 'status:free',
          sort_order: index,
          created_at: new Date(),
          updated_at: new Date(),
        })),
      );
      await models.Base.knex('products').insert(
        tierIds.map((id) => ({
          id,
          name: id,
          slug: id,
          type: 'paid',
          active: true,
          currency: 'usd',
          monthly_price: 500,
          yearly_price: 5000,
          created_at: new Date(),
        })),
      );
    });

    afterEach(async function () {
      await agent.useStaffTokenForOwner();

      const actionIds = await models.Base.knex('automation_actions')
        .whereIn('automation_id', models.Base.knex('automations').whereNull('slug').select('id'))
        .pluck('id');
      await models.Base.knex('automation_action_edges')
        .whereIn('source_action_id', actionIds)
        .orWhereIn('target_action_id', actionIds)
        .delete();
      await models.Base.knex('automation_action_revisions')
        .whereIn('action_id', actionIds)
        .delete();
      await models.Base.knex('automation_actions').whereIn('id', actionIds).delete();
      await models.Base.knex('automations').whereNull('slug').delete();
      await models.Base.knex('products').whereIn('id', tierIds).delete();
      await models.Base.knex('labels').whereIn('id', labelIds).delete();
      await models.Base.knex('segments').whereIn('id', segmentIds).delete();
    });

    for (const role of ['Owner', 'Admin'] satisfies ('Owner' | 'Admin')[]) {
      it(`${role} can create automations`, async function () {
        await agent[`useStaffTokenFor${role}`]();
        const { body } = await agent
          .post('automations')
          .body({ automations: [payload] })
          .expectStatus(201)
          .expect(cacheInvalidateHeaderNotSet());

        const created = body.automations[0];
        assert.equal(created.name, payload.name);
        assert.equal(created.description, payload.description);
        assert.equal(created.status, payload.status);
        assert.equal(created.slug, null);
        assert.deepEqual(created.trigger_rules, payload.trigger_rules);
        assert.deepEqual(
          created.actions,
          payload.actions.map((action) =>
            action.type === 'send_email'
              ? {
                  ...action,
                  stats: {
                    email_sent_count: 0,
                    email_opened_count: 0,
                    email_clicked_count: 0,
                    opened_rate: null,
                    clicked_rate: null,
                  },
                }
              : action,
          ),
        );
        assert.deepEqual(created.edges, payload.edges);

        const { body: read } = await agent.get(`automations/${created.id}`).expectStatus(200);
        assert.deepEqual(read.automations[0], created);
      });
    }

    for (const { name, trigger_rules } of [
      { name: 'free signup', trigger_rules: payload.trigger_rules },
      {
        name: 'any paid tier',
        trigger_rules: [
          {
            trigger_type: 'paid_subscription_started',
            scope: 'any_paid_tier',
            product_id: null,
            direction: null,
          },
        ],
      },
      {
        name: 'specific paid tier',
        trigger_rules: tierIds.map((productId) => ({
          trigger_type: 'paid_subscription_started',
          scope: 'specific_paid_tier',
          product_id: productId,
          direction: null,
        })),
      },
    ]) {
      it(`adds, edits, and reads ${name} rules`, async function () {
        const request = { ...payload, trigger_rules };
        const { body } = await agent
          .post('automations')
          .body({ automations: [request] })
          .expectStatus(201);
        const created = body.automations[0];
        assert.deepEqual(created.trigger_rules, trigger_rules);

        const { body: edited } = await agent
          .put(`automations/${created.id}`)
          .body({ automations: [{ ...request, name: 'Edited rules' }] })
          .expectStatus(200);
        assert.deepEqual(edited.automations[0].trigger_rules, trigger_rules);
        const { body: read } = await agent.get(`automations/${created.id}`).expectStatus(200);
        assert.deepEqual(read.automations[0], edited.automations[0]);
      });
    }

    it('Admin Integration can create an automation', async function () {
      await agent.useZapierAdminAPIKey();
      await agent
        .post('automations')
        .body({ automations: [payload] })
        .expectStatus(201);
    });

    it('creates automations for any paid tier', async function () {
      const { body } = await agent
        .post('automations')
        .body({
          automations: [
            {
              ...payload,
              trigger_rules: [
                {
                  trigger_type: 'paid_subscription_started',
                  scope: 'any_paid_tier',
                  product_id: null,
                  direction: null,
                },
              ],
            },
          ],
        })
        .expectStatus(201);
      assert.deepEqual(body.automations[0].trigger_rules, [
        {
          trigger_type: 'paid_subscription_started',
          scope: 'any_paid_tier',
          product_id: null,
          direction: null,
        },
      ]);
    });

    it('stores "selected paid tiers" automations', async function () {
      const { body } = await agent
        .post('automations')
        .body({
          automations: [
            {
              ...payload,
              trigger_rules: tierIds.map((productId) => ({
                trigger_type: 'paid_subscription_started',
                scope: 'specific_paid_tier',
                product_id: productId,
                direction: null,
              })),
            },
          ],
        })
        .expectStatus(201);

      const created = body.automations[0];
      assert.equal(created.name, payload.name);
      assert.deepEqual(
        created.trigger_rules,
        [...tierIds].toSorted().map((productId) => ({
          trigger_type: 'paid_subscription_started',
          scope: 'specific_paid_tier',
          product_id: productId,
          direction: null,
        })),
      );
      assert.deepEqual(
        (
          await models.Base.knex('automation_trigger_rules')
            .where({ automation_id: created.id })
            .pluck('product_id')
        ).sort(),
        [...tierIds].sort(),
      );
    });

    it('adds, replaces, preserves, and reads label rules', async function () {
      const { body } = await agent
        .post('automations')
        .body({
          automations: [{ ...payload, trigger_rules: labelRules(labelIds[0]) }],
        })
        .expectStatus(201);
      const created = body.automations[0];
      assert.deepEqual(created.trigger_rules, labelRules(labelIds[0]));

      const { body: edited } = await agent
        .put(`automations/${created.id}`)
        .body({
          automations: [{ ...payload, trigger_rules: labelRules(labelIds[1]) }],
        })
        .expectStatus(200);
      assert.deepEqual(edited.automations[0].trigger_rules, labelRules(labelIds[1]));
      const savedRules = await models.Base.knex('automation_trigger_rules').where(
        'automation_id',
        created.id,
      );
      assert.equal(savedRules.length, 1);
      assert.equal(savedRules[0].label_id, labelIds[1]);

      const { trigger_rules: _rules, ...withoutRules } = payload;
      const { body: preserved } = await agent
        .put(`automations/${created.id}`)
        .body({
          automations: [withoutRules],
        })
        .expectStatus(200);
      assert.deepEqual(preserved.automations[0].trigger_rules, labelRules(labelIds[1]));
      const { body: read } = await agent.get(`automations/${created.id}`).expectStatus(200);
      assert.deepEqual(read.automations[0], preserved.automations[0]);

      const { body: replaced } = await agent
        .put(`automations/${created.id}`)
        .body({
          automations: [payload],
        })
        .expectStatus(200);
      assert.deepEqual(replaced.automations[0].trigger_rules, payload.trigger_rules);
    });

    it('adds, replaces, and reads segment rules', async function () {
      const { body } = await agent
        .post('automations')
        .body({
          automations: [{ ...payload, trigger_rules: segmentRules(segmentIds[0]) }],
        })
        .expectStatus(201);
      const created = body.automations[0];
      assert.deepEqual(created.trigger_rules, segmentRules(segmentIds[0]));

      const { body: edited } = await agent
        .put(`automations/${created.id}`)
        .body({
          automations: [{ ...payload, trigger_rules: segmentRules(segmentIds[1]) }],
        })
        .expectStatus(200);
      assert.deepEqual(edited.automations[0].trigger_rules, segmentRules(segmentIds[1]));
      const savedRules = await models.Base.knex('automation_trigger_rules').where(
        'automation_id',
        created.id,
      );
      assert.equal(savedRules.length, 1);
      assert.equal(savedRules[0].segment_id, segmentIds[1]);

      const { body: read } = await agent.get(`automations/${created.id}`).expectStatus(200);
      assert.deepEqual(read.automations[0], edited.automations[0]);
    });

    it('trims name and description before saving', async function () {
      const { body } = await agent
        .post('automations')
        .body({
          automations: [
            {
              ...payload,
              name: ` \t${payload.name}\n `,
              description: ` \t${payload.description}\n `,
            },
          ],
        })
        .expectStatus(201);

      const created = body.automations[0];
      assert.equal(created.name, payload.name);
      assert.equal(created.description, payload.description);
      const { body: read } = await agent.get(`automations/${created.id}`).expectStatus(200);
      assert.deepEqual(read.automations[0], created);
    });

    it.each([{ trigger_rules: undefined }, { trigger_rules: null }])(
      'rejects missing or null trigger data %j',
      async function (triggerData) {
        await agent
          .post('automations')
          .body({ automations: [{ ...payload, ...triggerData }] })
          .expectStatus(422);
        assert.equal(
          await models.Base.knex('automations').where({ name: payload.name }).first(),
          undefined,
        );
      },
    );

    it('rejects duplicate names', async function () {
      await agent
        .post('automations')
        .body({ automations: [payload] })
        .expectStatus(201);
      await agent
        .post('automations')
        .body({ automations: [payload] })
        .expectStatus(422);
      assert.equal((await models.Base.knex('automations').where({ name: payload.name })).length, 1);
    });

    it.each(['name', 'description', 'status', 'actions', 'edges', 'trigger_rules'])(
      'requires %s',
      async function (field) {
        await agent
          .post('automations')
          .body({ automations: [{ ...payload, [field]: undefined }] })
          .expectStatus(422);
        assert.equal(
          await models.Base.knex('automations').where({ name: payload.name }).first(),
          undefined,
        );
      },
    );

    it('only adds the first automation from the request', async function () {
      const { body } = await agent
        .post('automations')
        .body({ automations: [payload, { ...payload, name: 'Ignored automation' }] })
        .expectStatus(201);
      assert.equal(body.automations[0].name, payload.name);
      assert.equal(
        await models.Base.knex('automations').where({ name: 'Ignored automation' }).first(),
        undefined,
      );
    });

    it.each([
      {},
      { automations: [] },
      { automations: [{ ...payload, name: '' }] },
      { automations: [{ ...payload, edges: [] }] },
      { automations: [{ ...payload, status: 'invalid' }] },
      { automations: [{ ...payload, trigger_rules: [] }] },
    ])('rejects malformed request %j', async function (data) {
      await agent
        .post('automations')
        .body(data)
        .expectStatus(!data.automations?.length ? 400 : 422);
      assert.equal(
        await models.Base.knex('automations').where({ name: payload.name }).first(),
        undefined,
      );
    });

    it('rejects missing tiers atomically', async function () {
      await models.Base.knex('products').where({ id: tierIds[1] }).delete();
      await agent
        .post('automations')
        .body({
          automations: [
            {
              ...payload,
              trigger_rules: tierIds.map((productId) => ({
                trigger_type: 'paid_subscription_started',
                scope: 'specific_paid_tier',
                product_id: productId,
                direction: null,
              })),
            },
          ],
        })
        .expectStatus(422);
      assert.equal(
        await models.Base.knex('automations').where({ name: payload.name }).first(),
        undefined,
      );
    });

    it('rejects free tiers atomically', async function () {
      await models.Base.knex('products').where({ id: tierIds[1] }).update({ type: 'free' });
      await agent
        .post('automations')
        .body({
          automations: [
            {
              ...payload,
              trigger_rules: tierIds.map((productId) => ({
                trigger_type: 'paid_subscription_started',
                scope: 'specific_paid_tier',
                product_id: productId,
                direction: null,
              })),
            },
          ],
        })
        .expectStatus(422);
      assert.equal(
        await models.Base.knex('automations').where({ name: payload.name }).first(),
        undefined,
      );
    });

    it('rejects archived tiers atomically', async function () {
      await models.Base.knex('products').where({ id: tierIds[1] }).update({ active: false });
      await agent
        .post('automations')
        .body({
          automations: [
            {
              ...payload,
              trigger_rules: tierIds.map((productId) => ({
                trigger_type: 'paid_subscription_started',
                scope: 'specific_paid_tier',
                product_id: productId,
                direction: null,
              })),
            },
          ],
        })
        .expectStatus(422);
      assert.equal(
        await models.Base.knex('automations').where({ name: payload.name }).first(),
        undefined,
      );
    });

    it('rejects missing labels atomically on add and edit', async function () {
      const invalid = { ...payload, trigger_rules: labelRules(ObjectId().toHexString()) };
      const { body: rejectedAdd } = await agent
        .post('automations')
        .body({ automations: [invalid] })
        .expectStatus(422);
      assert.equal(rejectedAdd.errors[0].property, 'trigger_rules');
      assert.equal(
        await models.Base.knex('automations').where('name', payload.name).first(),
        undefined,
      );

      const { body } = await agent
        .post('automations')
        .body({ automations: [payload] })
        .expectStatus(201);
      const created = body.automations[0];
      const { body: rejectedEdit } = await agent
        .put(`automations/${created.id}`)
        .body({ automations: [{ ...invalid, name: 'Rejected edit' }] })
        .expectStatus(422);
      assert.equal(rejectedEdit.errors[0].property, 'trigger_rules');
      const { body: read } = await agent.get(`automations/${created.id}`).expectStatus(200);
      assert.deepEqual(read.automations[0], created);
    });

    it('rejects more than one segment rule', async function () {
      const { body } = await agent
        .post('automations')
        .body({
          automations: [
            {
              ...payload,
              trigger_rules: [...segmentRules(segmentIds[0]), ...segmentRules(segmentIds[1])],
            },
          ],
        })
        .expectStatus(422);
      assert.equal(body.errors[0].property, 'trigger_rules');
      assert.equal(
        await models.Base.knex('automations').where('name', payload.name).first(),
        undefined,
      );
    });

    it('rejects missing segments atomically on add and edit', async function () {
      const invalid = { ...payload, trigger_rules: segmentRules(ObjectId().toHexString()) };
      const { body: rejectedAdd } = await agent
        .post('automations')
        .body({ automations: [invalid] })
        .expectStatus(422);
      assert.equal(rejectedAdd.errors[0].property, 'trigger_rules');
      assert.equal(
        await models.Base.knex('automations').where('name', payload.name).first(),
        undefined,
      );

      const { body } = await agent
        .post('automations')
        .body({ automations: [payload] })
        .expectStatus(201);
      const created = body.automations[0];
      const { body: rejectedEdit } = await agent
        .put(`automations/${created.id}`)
        .body({ automations: [{ ...invalid, name: 'Rejected edit' }] })
        .expectStatus(422);
      assert.equal(rejectedEdit.errors[0].property, 'trigger_rules');
      const { body: read } = await agent.get(`automations/${created.id}`).expectStatus(200);
      assert.deepEqual(read.automations[0], created);
    });

    it('rejects "segment entered" triggers when automationsSegments is disabled', async function () {
      const request = { ...payload, trigger_rules: segmentRules(segmentIds[0]) };
      const { body } = await agent
        .post('automations')
        .body({ automations: [request] })
        .expectStatus(201);

      mockManager.mockLabsDisabled('automationsSegments');
      for (const response of [
        await agent
          .post('automations')
          .body({ automations: [request] })
          .expectStatus(422),
        await agent
          .put(`automations/${body.automations[0].id}`)
          .body({ automations: [request] })
          .expectStatus(422),
      ]) {
        assert.equal(response.body.errors[0].property, 'trigger_rules');
        assert.equal(
          response.body.errors[0].context,
          'Segment entered triggers require automationsSegments to be enabled.',
        );
      }
    });

    it('rejects "label added" triggers when automationsLeadMagnets is disabled', async function () {
      const request = { ...payload, trigger_rules: labelRules(labelIds[0]) };
      const { body } = await agent
        .post('automations')
        .body({ automations: [request] })
        .expectStatus(201);

      mockManager.mockLabsDisabled('automationsLeadMagnets');
      for (const response of [
        await agent
          .post('automations')
          .body({ automations: [request] })
          .expectStatus(422),
        await agent
          .put(`automations/${body.automations[0].id}`)
          .body({ automations: [request] })
          .expectStatus(422),
      ]) {
        assert.equal(response.body.errors[0].property, 'trigger_rules');
        assert.equal(
          response.body.errors[0].context,
          'Label added triggers require automationsLeadMagnets to be enabled.',
        );
      }
    });

    it('returns 404 when automations is disabled', async function () {
      mockManager.mockLabsDisabled('automations');
      await agent
        .post('automations')
        .body({ automations: [payload] })
        .expectStatus(404);
    });

    it('denies unauthenticated requests', async function () {
      agent.resetAuthentication();
      await agent
        .post('automations')
        .body({ automations: [payload] })
        .expectStatus(403);
    });
    for (const role of ['Editor', 'Author', 'Contributor'] satisfies (
      | 'Editor'
      | 'Author'
      | 'Contributor'
    )[]) {
      it(`denies ${role} permission to add automations`, async function () {
        await agent[`useStaffTokenFor${role}`]();
        await agent
          .post('automations')
          .body({ automations: [payload] })
          .expectStatus(403)
          .expect(cacheInvalidateHeaderNotSet());
      });
    }
  });

  describe('browse', function () {
    async function createAutomationRun(automationId: string, createdAt: Date) {
      const runId = ObjectId().toHexString();
      await models.Base.knex('automation_runs').insert({
        id: runId,
        automation_id: automationId,
        member_id: null,
        member_email: 'member@example.com',
        created_at: createdAt,
        updated_at: createdAt,
      });
      return runId;
    }

    async function createAutomationRunStep(
      automationId: string,
      runId: string,
      status: 'pending' | 'finished' | 'failed',
    ) {
      const revisionId = await models.Base.knex('automation_action_revisions')
        .innerJoin(
          'automation_actions',
          'automation_actions.id',
          'automation_action_revisions.action_id',
        )
        .where('automation_actions.automation_id', automationId)
        .first('automation_action_revisions.id')
        .then((revision: { id: string }) => revision.id);
      const now = new Date();
      await models.Base.knex('automation_run_steps').insert({
        id: ObjectId().toHexString(),
        automation_run_id: runId,
        automation_action_revision_id: revisionId,
        ready_at: now,
        step_attempts: 0,
        started_at: null,
        finished_at: null,
        status,
        locked_by: null,
        locked_at: null,
        created_at: now,
        updated_at: now,
      });
    }

    async function deleteActionsForAutomationIds(automationIds: string[]) {
      const actionIds = await models.Base.knex('automation_actions')
        .whereIn('automation_id', automationIds)
        .pluck('id');
      await models.Base.knex('automation_action_edges')
        .whereIn('source_action_id', actionIds)
        .orWhereIn('target_action_id', actionIds)
        .del();
      await models.Base.knex('automation_action_revisions').whereIn('action_id', actionIds).del();
      await models.Base.knex('automation_actions').whereIn('id', actionIds).del();
    }

    async function createWelcomeEmailsForAutomations(automations: { id: string; slug: string }[]) {
      await models.Base.knex('welcome_email_automated_emails').insert(
        automations.map((automation) => ({
          id: ObjectId().toHexString(),
          welcome_email_automation_id: automation.id,
          next_welcome_email_automated_email_id: null,
          delay_days: 0,
          subject: `${automation.slug} subject`,
          lexical: NON_EMPTY_EMAIL_LEXICAL,
          email_design_setting_id: TEST_EMAIL_DESIGN_SETTING_ID,
          created_at: new Date(),
          updated_at: new Date(),
        })),
      );
    }

    async function assertWelcomeEmailActionsWereCreated(
      automations: { id: string; slug: string }[],
    ) {
      for (const automation of automations) {
        const { body } = await agent.get(`automations/${automation.id}`).expectStatus(200);

        assert.deepEqual(body.automations[0].edges, []);
        assert.equal(body.automations[0].actions.length, 1);
        assert.equal(body.automations[0].actions[0].type, 'send_email');
        assert.equal(
          body.automations[0].actions[0].data.email_subject,
          `${automation.slug} subject`,
        );
        assert.equal(body.automations[0].actions[0].data.email_lexical, NON_EMPTY_EMAIL_LEXICAL);
        assert.equal(
          body.automations[0].actions[0].data.email_design_setting_id,
          TEST_EMAIL_DESIGN_SETTING_ID,
        );
      }
    }

    it('returns automations sourced from the database', async function () {
      await agent
        .get('automations')
        .expectStatus(200)
        .expect(cacheInvalidateHeaderNotSet())
        .matchBodySnapshot({
          automations: [matchAutomationSummary(), matchAutomationSummary()],
          meta: {
            pagination: matchPagination(),
          },
        })
        .matchHeaderSnapshot({
          'content-version': anyContentVersion,
          etag: anyEtag,
        });
    });

    describe('with Tinybird configured', function () {
      const TINYBIRD_ENDPOINT = 'https://api.tinybird.co';

      let previousTinybirdInstance: typeof TinybirdServiceWrapper.instance;

      beforeEach(function () {
        previousTinybirdInstance = TinybirdServiceWrapper.instance;
        mockManager.mockSetting('web_analytics_enabled', false);
        configUtils.set('tinybird', {
          workspaceId: 'test-workspace-id',
          adminToken: 'test-admin-token',
          stats: { endpoint: TINYBIRD_ENDPOINT, version: 'v2' },
        });
        TinybirdServiceWrapper.init();
      });

      afterEach(async function () {
        await configUtils.restore();
        mockManager.restore();
        TinybirdServiceWrapper.instance = previousTinybirdInstance;
      });

      it('initializes automation stats through the Stats Tinybird gate with web analytics disabled', async function () {
        TinybirdServiceWrapper.reset();
        const { initializeTinybirdForStats } =
          await import('../../../core/server/services/stats/utils/tinybird');
        assert.equal(
          initializeTinybirdForStats({
            config: configUtils.config,
            settingsCache,
            tinybirdWrapper: TinybirdServiceWrapper,
          }),
          false,
        );
        const beforeBody = {
          automations: await models.Base.knex('automations').select('id').orderBy('name'),
        };
        const [automationId, otherAutomationId] = beforeBody.automations.map(
          (automation: { id: string }) => automation.id,
        );
        await createAutomationRun(automationId, new Date('2026-01-01T00:00:00.000Z'));

        const siteUuid = (await models.Settings.findOne({ key: 'site_uuid' })).get('value');
        const tinybird = nock(TINYBIRD_ENDPOINT)
          .get('/v0/pipes/api_automation_browse_stats.json')
          .query({ site_uuid: siteUuid, ghost_client: 'server' })
          .reply(200, {
            data: [
              {
                automation_id: automationId,
                last_run_created_at: '2026-02-01T01:00:00.000Z',
                total_run_count: 5,
                in_progress_run_count: 2,
              },
            ],
          });

        const { body } = await agent.get('automations').expectStatus(200);

        assert.ok(tinybird.isDone());
        const automation = body.automations.find((candidate) => candidate.id === automationId);
        assert.ok(automation);
        assert.deepEqual(automation.stats, {
          last_run_created_at: '2026-02-01T01:00:00.000Z',
          total_run_count: 5,
          in_progress_run_count: 2,
        });
        const otherAutomation = body.automations.find(
          (candidate) => candidate.id === otherAutomationId,
        );
        assert.ok(otherAutomation);
        assert.deepEqual(otherAutomation.stats, {
          last_run_created_at: null,
          total_run_count: 0,
          in_progress_run_count: 0,
        });
      });

      it('omits stats when Tinybird is unconfigured', async function () {
        configUtils.set('tinybird:stats', null);
        const [automation] = await models.Base.knex('automations').select('id');
        await createAutomationRun(automation.id, new Date('2026-01-01T00:00:00.000Z'));
        const { body } = await agent.get('automations').expectStatus(200);
        assert.ok(body.automations.every((item) => !Object.hasOwn(item, 'stats')));
      });

      it('omits stats when the Tinybird service is unavailable', async function () {
        TinybirdServiceWrapper.instance = null;
        const { body } = await agent.get('automations').expectStatus(200);
        assert.equal(body.automations.length, 2);
        assert.ok(body.automations.every((item) => !Object.hasOwn(item, 'stats')));
      });

      it('omits stats when no Tinybird token is available', async function () {
        sinon.stub(TinybirdServiceWrapper.instance, 'getToken').returns(null);
        const [automation] = await models.Base.knex('automations').select('id');
        await createAutomationRun(automation.id, new Date('2026-01-01T00:00:00.000Z'));

        const { body } = await agent.get('automations').expectStatus(200);

        assert.ok(!Object.hasOwn(findAutomation(body.automations, automation.id), 'stats'));
      });

      it.each([undefined, ''])(
        'omits stats without requesting Tinybird when the local token is %j',
        async function (token) {
          configUtils.set('tinybird', {
            stats: { local: { enabled: true, endpoint: TINYBIRD_ENDPOINT, token } },
          });
          TinybirdServiceWrapper.init();
          const [automation] = await models.Base.knex('automations').select('id');
          await createAutomationRun(automation.id, new Date('2026-01-01T00:00:00.000Z'));
          const siteUuid = (await models.Settings.findOne({ key: 'site_uuid' })).get('value');
          const tinybird = nock(TINYBIRD_ENDPOINT)
            .get('/v0/pipes/api_automation_browse_stats.json')
            .query({ site_uuid: siteUuid, ghost_client: 'server' })
            .reply(200, { data: [] });

          const { body } = await agent.get('automations').expectStatus(200);

          assert.equal(tinybird.isDone(), false);
          assert.ok(!Object.hasOwn(findAutomation(body.automations, automation.id), 'stats'));
        },
      );

      it.each(['client preparation', 'request construction'])(
        'omits stats when token generation throws during %s',
        async function (stage) {
          const error = sinon.stub(logging, 'error');
          const getToken = sinon.stub(TinybirdServiceWrapper.instance, 'getToken');
          if (stage === 'request construction') {
            getToken.onFirstCall().returns({ token: 'test-token' });
            getToken.onSecondCall().throws(new Error('Token signing failed'));
          } else {
            getToken.throws(new Error('Token signing failed'));
          }
          const [automation] = await models.Base.knex('automations').select('id');
          await createAutomationRun(automation.id, new Date('2026-01-01T00:00:00.000Z'));

          const { body } = await agent.get('automations').expectStatus(200);

          assert.ok(!Object.hasOwn(findAutomation(body.automations, automation.id), 'stats'));
          assert.ok(error.calledOnce);
        },
      );

      it.each([
        { reason: 'missing', status: 404, response: 'missing pipe' },
        { reason: 'unavailable', status: 500, response: 'nope' },
        { reason: 'invalid JSON', status: 200, response: '{' },
        { reason: 'missing data', status: 200, response: {} },
        { reason: 'malformed', status: 200, response: { data: [{ automation_id: 42 }] } },
      ])('omits stats when Tinybird is $reason', async function ({ status, response }) {
        sinon.stub(logging, 'error');
        const [automation] = await models.Base.knex('automations').select('id');
        const createdAt = new Date('2026-01-01T00:00:00.000Z');
        const runId = await createAutomationRun(automation.id, createdAt);
        await createAutomationRunStep(automation.id, runId, 'pending');
        const siteUuid = (await models.Settings.findOne({ key: 'site_uuid' })).get('value');
        const tinybird = nock(TINYBIRD_ENDPOINT)
          .get('/v0/pipes/api_automation_browse_stats.json')
          .query({ site_uuid: siteUuid, ghost_client: 'server' })
          .reply(status, response);

        const { body } = await agent.get('automations').expectStatus(200);

        assert.ok(tinybird.isDone());
        assert.equal(body.automations.length, 2);
        assert.ok(body.automations.every((item) => !Object.hasOwn(item, 'stats')));
      });

      it.each(['ETIMEDOUT', 'ECONNRESET'])(
        'omits stats when the Tinybird request fails with %s',
        async function (code) {
          sinon.stub(logging, 'error');
          const siteUuid = (await models.Settings.findOne({ key: 'site_uuid' })).get('value');
          const tinybird = nock(TINYBIRD_ENDPOINT)
            .get('/v0/pipes/api_automation_browse_stats.json')
            .query({ site_uuid: siteUuid, ghost_client: 'server' })
            .replyWithError({ code, message: 'Tinybird request failed' });

          const { body } = await agent.get('automations').expectStatus(200);

          assert.ok(tinybird.isDone());
          assert.equal(body.automations.length, 2);
          assert.ok(body.automations.every((item) => !Object.hasOwn(item, 'stats')));
        },
      );

      it('omits stats after one retryable response without the test-only retry override', async function () {
        // Load after database initialization, which clears the CommonJS module cache.
        const loadCommonJS = createRequire(__filename);
        const requestExternal: { extend(options: ExtendOptions): Got } = loadCommonJS(
          '../../../core/server/lib/request-external',
        );
        // Use Got's normal retry policy, without request-external's test-only hook.
        const extend = sinon
          .stub(requestExternal, 'extend')
          .callsFake((options: ExtendOptions) => got.extend(options));
        sinon.stub(logging, 'error');
        const [automation] = await models.Base.knex('automations').select('id');
        await createAutomationRun(automation.id, new Date('2026-01-01T00:00:00.000Z'));
        const siteUuid = (await models.Settings.findOne({ key: 'site_uuid' })).get('value');
        const firstAttempt = nock(TINYBIRD_ENDPOINT)
          .get('/v0/pipes/api_automation_browse_stats.json')
          .query({ site_uuid: siteUuid, ghost_client: 'server' })
          .reply(503, 'unavailable');
        const retry = nock(TINYBIRD_ENDPOINT)
          .get('/v0/pipes/api_automation_browse_stats.json')
          .query({ site_uuid: siteUuid, ghost_client: 'server' })
          .reply(200, { data: [] });

        const { body } = await agent.get('automations').expectStatus(200);

        assert.ok(extend.calledOnce);
        assert.ok(firstAttempt.isDone());
        assert.equal(retry.isDone(), false);
        assert.ok(!Object.hasOwn(findAutomation(body.automations, automation.id), 'stats'));
      });

      it('keeps zero stats for a successful empty Tinybird response', async function () {
        const [automation] = await models.Base.knex('automations').select('id');
        await createAutomationRun(automation.id, new Date('2026-01-01T00:00:00.000Z'));
        const siteUuid = (await models.Settings.findOne({ key: 'site_uuid' })).get('value');
        const tinybird = nock(TINYBIRD_ENDPOINT)
          .get('/v0/pipes/api_automation_browse_stats.json')
          .query({ site_uuid: siteUuid, ghost_client: 'server' })
          .reply(200, { data: [] });

        const { body } = await agent.get('automations').expectStatus(200);

        assert.ok(tinybird.isDone());
        assert.deepEqual(findAutomation(body.automations, automation.id).stats, {
          last_run_created_at: null,
          total_run_count: 0,
          in_progress_run_count: 0,
        });
      });
    });

    it('upserts the default free and paid automations', async function () {
      const existingAutomations = await models.Base.knex('automations')
        .select('id')
        .whereIn('slug', Object.values(MEMBER_WELCOME_EMAIL_SLUGS));
      const existingAutomationIds = existingAutomations.map(
        (automation: { id: string }) => automation.id,
      );

      await deleteActionsForAutomationIds(existingAutomationIds);
      await models.Base.knex('automations').whereIn('id', existingAutomationIds).del();

      await agent.get('automations/').expectStatus(200).expect(cacheInvalidateHeaderNotSet());

      const automations: Automation[] = await models.Base.knex('automations')
        .select('id', 'name', 'slug', 'status')
        .whereIn('slug', Object.values(MEMBER_WELCOME_EMAIL_SLUGS))
        .orderBy('slug');

      assert.deepEqual(
        automations.map(({ name, slug, status }) => ({ name, slug, status })),
        [
          {
            name: 'Free member welcome flow',
            slug: MEMBER_WELCOME_EMAIL_SLUGS.free,
            status: 'inactive',
          },
          {
            name: 'Paid member welcome flow',
            slug: MEMBER_WELCOME_EMAIL_SLUGS.paid,
            status: 'inactive',
          },
        ].sort((left, right) => left.slug.localeCompare(right.slug)),
      );

      await createWelcomeEmailsForAutomations(automations);

      await agent.get('automations/').expectStatus(200).expect(cacheInvalidateHeaderNotSet());

      await assertWelcomeEmailActionsWereCreated(automations);
    });

    it('creates copied send_email actions for default welcome email automations without actions', async function () {
      const automations: Automation[] = await models.Base.knex('automations')
        .select('id', 'slug')
        .whereIn('slug', Object.values(MEMBER_WELCOME_EMAIL_SLUGS));
      const automationIds = automations.map((automation: { id: string }) => automation.id);

      await deleteActionsForAutomationIds(automationIds);
      await createWelcomeEmailsForAutomations(automations);

      await agent.get('automations/').expectStatus(200).expect(cacheInvalidateHeaderNotSet());

      await assertWelcomeEmailActionsWereCreated(automations);

      await agent.get('automations/').expectStatus(200);

      const totalActions = await models.Base.knex('automation_actions')
        .whereIn('automation_id', automationIds)
        .whereNull('deleted_at')
        .count('id as count')
        .first();

      assert.equal(Number(totalActions.count), 2);
    });
  });

  describe('read', function () {
    it('returns the automation, ordered actions, and edges sourced from the database', async function () {
      const { body: browseBody } = await agent.get('automations').expectStatus(200);

      const automation = browseBody.automations.find(
        (candidate) => candidate.slug === MEMBER_WELCOME_EMAIL_SLUGS.free,
      );
      assert(automation);

      await agent
        .get(`automations/${automation.id}`)
        .expectStatus(200)
        .expect(cacheInvalidateHeaderNotSet())
        .matchBodySnapshot({
          automations: [matchAutomation()],
        })
        .matchHeaderSnapshot({
          'content-version': anyContentVersion,
          etag: anyEtag,
        });
    });

    it('returns aggregate click stats for email actions', async function () {
      const { body: browseBody } = await agent.get('automations').expectStatus(200);
      const automationId = browseBody.automations[0].id;
      const action = await models.Base.knex('automation_actions')
        .where({ automation_id: automationId, type: 'send_email' })
        .whereNull('deleted_at')
        .first();
      await models.Base.knex('automation_action_revisions')
        .where('action_id', action.id)
        .update({ email_sent_count: 3, email_clicked_count: 2 });

      await agent
        .get(`automations/${automationId}`)
        .expectStatus(200)
        .expect(({ body }) => {
          const emailAction = body.automations[0].actions.find(
            (candidate) => candidate.id === action.id,
          );
          assert.ok(emailAction);
          assert.deepEqual(emailAction.stats, {
            email_clicked_count: 2,
            email_sent_count: 3,
            email_opened_count: 0,
            opened_rate: 0,
            clicked_rate: 67,
          });
        });
    });
  });

  describe('action links', function () {
    it('returns unique member click counts grouped across revisions', async function () {
      const { body } = await agent.get('automations').expectStatus(200);
      const automationId = body.automations[0].id;
      const action = await models.Base.knex('automation_actions')
        .where({ automation_id: automationId, type: 'send_email' })
        .first();
      const revision = await models.Base.knex('automation_action_revisions')
        .where('action_id', action.id)
        .first();
      const secondRevisionId = ObjectId().toHexString();
      await models.Base.knex('automation_action_revisions').insert({
        id: secondRevisionId,
        action_id: action.id,
        created_at: new Date('2026-07-21T12:00:00.000Z'),
        email_subject: 'Updated email',
        email_lexical: NON_EMPTY_EMAIL_LEXICAL,
        email_design_setting_id: TEST_EMAIL_DESIGN_SETTING_ID,
      });

      const redirects = [
        {
          id: ObjectId().toHexString(),
          from: `/r/${ObjectId().toHexString()}`,
          to: 'https://example.com/alpha',
          to_hash: hashRedirectDestination('https://example.com/alpha'),
          automation_action_revision_id: revision.id,
          created_at: new Date(),
        },
        {
          id: ObjectId().toHexString(),
          from: `/r/${ObjectId().toHexString()}`,
          to: 'https://example.com/alpha',
          to_hash: hashRedirectDestination('https://example.com/alpha'),
          automation_action_revision_id: secondRevisionId,
          created_at: new Date(),
        },
        {
          id: ObjectId().toHexString(),
          from: `/r/${ObjectId().toHexString()}`,
          to: 'https://example.com/zero',
          to_hash: hashRedirectDestination('https://example.com/zero'),
          automation_action_revision_id: secondRevisionId,
          created_at: new Date(),
        },
      ];
      await models.Base.knex('redirects').insert(redirects);
      await models.Base.knex('members_click_events').insert([
        {
          id: ObjectId().toHexString(),
          member_id: fixtureManager.get('members', 0).id,
          redirect_id: redirects[0].id,
          created_at: new Date(),
        },
        {
          id: ObjectId().toHexString(),
          member_id: fixtureManager.get('members', 0).id,
          redirect_id: redirects[1].id,
          created_at: new Date(),
        },
        {
          id: ObjectId().toHexString(),
          member_id: fixtureManager.get('members', 1).id,
          redirect_id: redirects[1].id,
          created_at: new Date(),
        },
      ]);

      const { body: linksBody } = await agent
        .get(`automations/${automationId}/actions/${action.id}/links`)
        .expectStatus(200)
        .expect(cacheInvalidateHeaderNotSet());
      assert.deepEqual(linksBody, {
        automation_action_links: [
          {
            url: 'https://example.com/alpha',
            clicked_count: 2,
          },
          {
            url: 'https://example.com/zero',
            clicked_count: 0,
          },
        ],
      });
    });

    it('returns 404 when the action belongs to a different automation', async function () {
      const { body } = await agent.get('automations').expectStatus(200);
      const action = await models.Base.knex('automation_actions')
        .where('automation_id', body.automations[0].id)
        .first();

      await agent
        .get(`automations/${body.automations[1].id}/actions/${action.id}/links`)
        .expectStatus(404)
        .expect(cacheInvalidateHeaderNotSet());
    });

    it('requires an authenticated admin', async function () {
      agent.resetAuthentication();
      await agent
        .get(`automations/${ObjectId().toHexString()}/actions/${ObjectId().toHexString()}/links`)
        .expectStatus(403);
      await agent.loginAsOwner();
    });
  });

  describe('email preview', function () {
    it('renders draft content without welcome email content rows', async function () {
      const { body: browseBody } = await agent.get('automations').expectStatus(200);

      const automationId = browseBody.automations[0].id;

      await models.Base.knex('welcome_email_automated_emails').del();

      await agent
        .post(`automations/${automationId}/email_preview/`)
        .body({
          subject: 'Automation Subject',
          lexical: NON_EMPTY_EMAIL_LEXICAL,
        })
        .expectStatus(200)
        .expect(cacheInvalidateHeaderNotSet())
        .expect(({ body }) => {
          assert.equal(body.automation_email_previews.length, 1);
          assert.equal(body.automation_email_previews[0].subject, 'Automation Subject');
          assert.match(body.automation_email_previews[0].html, /Lorem ipsum/);
          assert.match(body.automation_email_previews[0].plaintext, /Lorem ipsum/);
        })
        .matchHeaderSnapshot({
          'content-version': anyContentVersion,
          etag: anyEtag,
        });

      const welcomeEmailRow = await models.Base.knex('welcome_email_automated_emails')
        .where('welcome_email_automation_id', automationId)
        .first('id');
      assert.equal(welcomeEmailRow, undefined);
    });

    it('cannot render preview for a missing automation', async function () {
      await agent
        .post('automations/abcd1234abcd1234abcd1234/email_preview/')
        .body({
          subject: 'Automation Subject',
          lexical: NON_EMPTY_EMAIL_LEXICAL,
        })
        .expectStatus(404)
        .expect(({ body }) => {
          assert.equal(body.errors.length, 1);
          assert.equal(typeof body.errors[0].id, 'string');
        });
    });

    it('cannot render preview without content', async function () {
      const { body: browseBody } = await agent.get('automations').expectStatus(200);

      await agent
        .post(`automations/${browseBody.automations[0].id}/email_preview/`)
        .body({
          subject: 'Automation Subject',
        })
        .expectStatus(422)
        .expect(({ body }) => {
          assert.equal(body.errors.length, 1);
          assert.equal(body.errors[0].property, 'lexical');
        });
    });
  });

  describe('email test', function () {
    it('sends a test email without welcome email content rows', async function () {
      sinon.stub(mailService.GhostMailer.prototype, 'send').resolves('Mail sent');

      const { body: browseBody } = await agent.get('automations').expectStatus(200);

      const automationId = browseBody.automations[0].id;

      await models.Base.knex('welcome_email_automated_emails').del();

      await agent
        .post(`automations/${automationId}/email_test/`)
        .body({
          email: 'test@ghost.org',
          subject: 'Automation Subject',
          lexical: NON_EMPTY_EMAIL_LEXICAL,
        })
        .expectStatus(204)
        .expectEmptyBody()
        .expect(cacheInvalidateHeaderNotSet());

      sinon.assert.calledOnce(mailService.GhostMailer.prototype.send);
    });

    it('cannot send a test email to an invalid email address', async function () {
      const { body: browseBody } = await agent.get('automations').expectStatus(200);

      await agent
        .post(`automations/${browseBody.automations[0].id}/email_test/`)
        .body({
          email: 'not-an-email',
          subject: 'Automation Subject',
          lexical: NON_EMPTY_EMAIL_LEXICAL,
        })
        .expectStatus(422)
        .expect(({ body }) => {
          assert.equal(body.errors.length, 1);
        });
    });
  });

  describe('edit', function () {
    it('can disable an automation without changing anything else', async function () {
      const { body: browseBody } = await agent.get('automations').expectStatus(200);
      const id = browseBody.automations[0].id;
      const { body: beforeBody } = await agent.get(`automations/${id}`).expectStatus(200);
      const initial = beforeBody.automations[0];

      const { body } = await agent
        .put(`automations/${id}`)
        .body({ automations: [{ status: 'inactive' }] })
        .expectStatus(200)
        .expect(cacheInvalidateHeaderNotSet());
      assert.deepEqual(body.automations[0], {
        ...initial,
        status: 'inactive',
        updated_at: body.automations[0].updated_at,
      });
    });

    it('rejects status-only activation', async function () {
      const { body: browseBody } = await agent.get('automations').expectStatus(200);
      const id = browseBody.automations[0].id;
      const { body: beforeBody } = await agent.get(`automations/${id}`).expectStatus(200);
      const { body } = await agent
        .put(`automations/${id}`)
        .body({ automations: [{ status: 'active' }] })
        .expectStatus(422);
      assert.match(
        body.errors[0].context,
        /Status-only automation edits can only set status to inactive or archived/,
      );
      const { body: afterBody } = await agent.get(`automations/${id}`).expectStatus(200);
      assert.deepEqual(afterBody, beforeBody);
    });

    it('replaces the graph and returns automation details', async function () {
      const { body: browseBody } = await agent.get('automations').expectStatus(200);

      const automationId = browseBody.automations[0].id;
      const [tierId] = await models.Base.knex('products').pluck('id');
      assert(tierId);
      await models.Base.knex('automation_trigger_rules')
        .where('automation_id', automationId)
        .delete();
      await models.Base.knex('automation_trigger_rules').insert([
        {
          id: ObjectId().toHexString(),
          automation_id: automationId,
          created_at: new Date(),
          trigger_type: 'paid_subscription_started',
          scope: 'specific_paid_tier',
          product_id: tierId,
          direction: null,
        },
      ]);
      const waitActionId = ObjectId().toHexString();
      const emailActionId = ObjectId().toHexString();
      const { body: beforeBody } = await agent.get(`automations/${automationId}`).expectStatus(200);
      const emailLexical = JSON.stringify({
        root: {
          children: [],
          direction: null,
          format: '',
          indent: 0,
          type: 'root',
          version: 1,
        },
      });

      const { body: editBody } = await agent
        .put(`automations/${automationId}`)
        .body({
          automations: [
            {
              status: 'inactive',
              actions: [
                {
                  id: waitActionId,
                  type: 'wait',
                  data: {
                    wait_hours: 24,
                  },
                },
                {
                  id: emailActionId,
                  type: 'send_email',
                  data: {
                    email_subject: 'Hello from the editor',
                    email_lexical: emailLexical,
                    email_design_setting_id: TEST_EMAIL_DESIGN_SETTING_ID,
                  },
                },
              ],
              edges: [
                {
                  source_action_id: waitActionId,
                  target_action_id: emailActionId,
                },
              ],
            },
          ],
        })
        .expectStatus(200)
        .expect(cacheInvalidateHeaderNotSet());

      const automation = editBody.automations[0];
      assert.equal(automation.name, beforeBody.automations[0].name);
      assert.equal(automation.status, 'inactive');
      assert.deepEqual(automation.trigger_rules, [
        {
          trigger_type: 'paid_subscription_started',
          scope: 'specific_paid_tier',
          product_id: tierId,
          direction: null,
        },
      ]);
      assert.equal(automation.actions.length, 2);
      assert.equal(automation.edges.length, 1);
      assert.equal(automation.actions[0].id, waitActionId);
      assert.equal(automation.actions[1].id, emailActionId);
      assert.equal(automation.actions[0].type, 'wait');
      assert.equal(automation.actions[0].data.wait_hours, 24);
      assert.equal(automation.actions[1].type, 'send_email');
      assert.equal(automation.actions[1].data.email_subject, 'Hello from the editor');
      assert.equal(automation.edges[0].source_action_id, automation.actions[0].id);
      assert.equal(automation.edges[0].target_action_id, automation.actions[1].id);

      const { body: readBody } = await agent.get(`automations/${automationId}`).expectStatus(200);

      assert.deepEqual(readBody.automations[0], automation);
    });

    it('preserves creation metadata when editing actions', async function () {
      const { body } = await agent.get('automations').expectStatus(200);
      const { id } = body.automations[0];
      const [tierId] = await models.Base.knex('products').pluck('id');
      assert(tierId);
      const original = {
        name: 'Created automation',
        description: 'Welcome selected members',
      };
      await models.Base.knex('automations').where({ id }).update(original);
      await models.Base.knex('automation_trigger_rules').where('automation_id', id).delete();
      await models.Base.knex('automation_trigger_rules').insert([
        {
          id: ObjectId().toHexString(),
          automation_id: id,
          created_at: new Date(),
          trigger_type: 'paid_subscription_started',
          scope: 'specific_paid_tier',
          product_id: tierId,
          direction: null,
        },
      ]);

      const { body: edited } = await agent
        .put(`automations/${id}`)
        .body({
          automations: [{ status: 'inactive', actions: [buildWaitAction()], edges: [] }],
        })
        .expectStatus(200);

      assert.equal(edited.automations[0].name, original.name);
      assert.equal(edited.automations[0].description, original.description);
      assert.deepEqual(edited.automations[0].trigger_rules, [
        {
          trigger_type: 'paid_subscription_started',
          scope: 'specific_paid_tier',
          product_id: tierId,
          direction: null,
        },
      ]);
    });

    it('allows an automation with a single action and no edges', async function () {
      const { body: browseBody } = await agent.get('automations').expectStatus(200);

      const automationId = browseBody.automations[0].id;
      const actionId = ObjectId().toHexString();

      const { body: editBody } = await agent
        .put(`automations/${automationId}`)
        .body({
          automations: [
            {
              status: 'inactive',
              actions: [
                {
                  id: actionId,
                  type: 'wait',
                  data: {
                    wait_hours: 24,
                  },
                },
              ],
              edges: [],
            },
          ],
        })
        .expectStatus(200)
        .expect(cacheInvalidateHeaderNotSet());

      const automation = editBody.automations[0];
      assert.equal(automation.status, 'inactive');
      assert.deepEqual(automation.actions, [
        {
          id: actionId,
          type: 'wait',
          data: {
            wait_hours: 24,
          },
        },
      ]);
      assert.deepEqual(automation.edges, []);

      const { body: readBody } = await agent.get(`automations/${automationId}`).expectStatus(200);

      assert.deepEqual(readBody.automations[0], automation);
    });

    it('allows an automation with 50 actions', async function () {
      const { body: browseBody } = await agent.get('automations').expectStatus(200);

      const automationId = browseBody.automations[0].id;
      const actions = Array.from({ length: 50 }, buildWaitAction);
      const edges = buildLinearEdges(actions);

      const { body: editBody } = await agent
        .put(`automations/${automationId}`)
        .body({
          automations: [
            {
              status: 'inactive',
              actions,
              edges,
            },
          ],
        })
        .expectStatus(200)
        .expect(cacheInvalidateHeaderNotSet());

      const automation = editBody.automations[0];
      assert.equal(automation.status, 'inactive');
      assert.equal(automation.actions.length, 50);
      assert.equal(automation.edges.length, 49);
      assert.deepEqual(automation.actions, actions);
      assert.deepEqual(automation.edges, edges);
    });

    for (const graph of [{ actions: [buildWaitAction()] }, { edges: [] }]) {
      it(`rejects ${Object.keys(graph)[0]} without the other graph field`, async function () {
        const { body: browseBody } = await agent.get('automations').expectStatus(200);
        const id = browseBody.automations[0].id;
        const { body: beforeBody } = await agent.get(`automations/${id}`).expectStatus(200);
        const { body } = await agent
          .put(`automations/${id}`)
          .body({ automations: [{ status: 'inactive', ...graph }] })
          .expectStatus(422);
        assert.match(body.errors[0].context, /Invalid automation edit payload/);
        const { body: afterBody } = await agent.get(`automations/${id}`).expectStatus(200);
        assert.deepEqual(afterBody, beforeBody);
      });
    }

    it('rejects an automation with more than 50 actions', async function () {
      const { body: browseBody } = await agent.get('automations').expectStatus(200);

      const automationId = browseBody.automations[0].id;

      const { body: beforeBody } = await agent.get(`automations/${automationId}`).expectStatus(200);

      const actions = Array.from({ length: 51 }, buildWaitAction);

      await agent
        .put(`automations/${automationId}`)
        .body({
          automations: [
            {
              status: 'inactive',
              actions,
              edges: buildLinearEdges(actions),
            },
          ],
        })
        .expectStatus(422)
        .expect(cacheInvalidateHeaderNotSet());

      const { body: afterBody } = await agent.get(`automations/${automationId}`).expectStatus(200);

      assert.deepEqual(afterBody, beforeBody);
    });

    it('rejects an invalid automation status', async function () {
      const { body: browseBody } = await agent.get('automations').expectStatus(200);

      const { body: readBody } = await agent
        .get(`automations/${browseBody.automations[0].id}`)
        .expectStatus(200);

      await agent
        .put(`automations/${browseBody.automations[0].id}`)
        .body({
          automations: [
            {
              status: 'paused',
              actions: readBody.automations[0].actions,
              edges: readBody.automations[0].edges,
            },
          ],
        })
        .expectStatus(422)
        .expect(cacheInvalidateHeaderNotSet());
    });

    it('allows saving an inactive draft with an empty email subject and body', async function () {
      const { body: browseBody } = await agent.get('automations').expectStatus(200);

      const automationId = browseBody.automations[0].id;
      const emailAction = buildSendEmailAction({
        email_subject: '',
        email_lexical: EMPTY_EMAIL_LEXICAL,
      });

      const { body: editBody } = await agent
        .put(`automations/${automationId}`)
        .body({
          automations: [
            {
              status: 'inactive',
              actions: [emailAction],
              edges: [],
            },
          ],
        })
        .expectStatus(200)
        .expect(cacheInvalidateHeaderNotSet());

      assert.equal(editBody.automations[0].status, 'inactive');
      assert.equal(editBody.automations[0].actions[0].data.email_subject, '');
    });

    it('resolves default email design setting slugs when saving a send email action', async function () {
      const { body: browseBody } = await agent.get('automations').expectStatus(200);

      const automationId = browseBody.automations[0].id;
      const emailAction = buildSendEmailAction({
        email_design_setting_id: 'default-automated-email',
      });

      const { body: editBody } = await agent
        .put(`automations/${automationId}`)
        .body({
          automations: [
            {
              status: 'inactive',
              actions: [emailAction],
              edges: [],
            },
          ],
        })
        .expectStatus(200)
        .expect(cacheInvalidateHeaderNotSet());

      const designSettingId = editBody.automations[0].actions[0].data.email_design_setting_id;
      assert.ok(typeof designSettingId === 'string');
      assert.notEqual(designSettingId, 'default-automated-email');
      assert.equal(ObjectId.isValid(designSettingId), true);
    });

    it('rejects activating an automation with an empty email subject', async function () {
      const { body: browseBody } = await agent.get('automations').expectStatus(200);

      const automationId = browseBody.automations[0].id;

      const { body: beforeBody } = await agent.get(`automations/${automationId}`).expectStatus(200);

      await agent
        .put(`automations/${automationId}`)
        .body({
          automations: [
            {
              status: 'active',
              actions: [buildSendEmailAction({ email_subject: '' })],
              edges: [],
            },
          ],
        })
        .expectStatus(422)
        .expect(cacheInvalidateHeaderNotSet());

      const { body: afterBody } = await agent.get(`automations/${automationId}`).expectStatus(200);

      assert.deepEqual(afterBody, beforeBody);
    });

    it('rejects activating an automation with an empty email body', async function () {
      const { body: browseBody } = await agent.get('automations').expectStatus(200);

      const automationId = browseBody.automations[0].id;

      const { body: beforeBody } = await agent.get(`automations/${automationId}`).expectStatus(200);

      await agent
        .put(`automations/${automationId}`)
        .body({
          automations: [
            {
              status: 'active',
              actions: [buildSendEmailAction({ email_lexical: EMPTY_EMAIL_LEXICAL })],
              edges: [],
            },
          ],
        })
        .expectStatus(422)
        .expect(cacheInvalidateHeaderNotSet());

      const { body: afterBody } = await agent.get(`automations/${automationId}`).expectStatus(200);

      assert.deepEqual(afterBody, beforeBody);
    });

    it('allows activating an automation with complete email steps', async function () {
      const { body: browseBody } = await agent.get('automations').expectStatus(200);

      const automationId = browseBody.automations[0].id;

      const { body: editBody } = await agent
        .put(`automations/${automationId}`)
        .body({
          automations: [
            {
              status: 'active',
              actions: [buildSendEmailAction()],
              edges: [],
            },
          ],
        })
        .expectStatus(200)
        .expect(cacheInvalidateHeaderNotSet());

      assert.equal(editBody.automations[0].status, 'active');
    });

    it('rejects an empty edit payload', async function () {
      const { body: browseBody } = await agent.get('automations').expectStatus(200);

      await agent
        .put(`automations/${browseBody.automations[0].id}`)
        .body({
          automations: [
            {
              actions: null,
            },
          ],
        })
        .expectStatus(422)
        .expect(cacheInvalidateHeaderNotSet());
    });

    it.each(['inactive', 'archived'] as const)(
      'saves an empty %s automation graph',
      async function (status) {
        const { body: browseBody } = await agent.get('automations').expectStatus(200);

        const automationId = browseBody.automations[0].id;

        const { body: savedBody } = await agent
          .put(`automations/${automationId}`)
          .body({ automations: [{ status, actions: [], edges: [] }] })
          .expectStatus(200);

        assert.equal(savedBody.automations[0].status, status);
        assert.deepEqual(savedBody.automations[0].actions, []);
        assert.deepEqual(savedBody.automations[0].edges, []);
        await agent.get('automations').expectStatus(200);
        const { body: readBody } = await agent.get(`automations/${automationId}`).expectStatus(200);
        assert.deepEqual(readBody.automations[0].actions, []);
        assert.equal(readBody.automations[0].status, status);
      },
    );

    it('rejects activation with no actions or edges', async function () {
      const { body: browseBody } = await agent.get('automations').expectStatus(200);

      const automationId = browseBody.automations[0].id;

      const { body: beforeBody } = await agent.get(`automations/${automationId}`).expectStatus(200);

      await agent
        .put(`automations/${automationId}`)
        .body({
          automations: [{ status: 'active', actions: [], edges: [] }],
        })
        .expectStatus(422)
        .expect(cacheInvalidateHeaderNotSet());

      const { body: afterBody } = await agent.get(`automations/${automationId}`).expectStatus(200);

      assert.deepEqual(afterBody, beforeBody);
    });

    it('rejects an action with an invalid type', async function () {
      const { body: browseBody } = await agent.get('automations').expectStatus(200);

      const automationId = browseBody.automations[0].id;

      const { body: beforeBody } = await agent.get(`automations/${automationId}`).expectStatus(200);

      const { body: errorBody } = await agent
        .put(`automations/${automationId}`)
        .body({
          automations: [
            {
              status: 'inactive',
              actions: [
                {
                  id: ObjectId().toHexString(),
                  type: 'sms',
                  data: {},
                },
              ],
              edges: [],
            },
          ],
        })
        .expectStatus(422)
        .expect(cacheInvalidateHeaderNotSet());

      assert.match(errorBody.errors[0].context, /actions\.0\.type/);

      const { body: afterBody } = await agent.get(`automations/${automationId}`).expectStatus(200);

      assert.deepEqual(afterBody, beforeBody);
    });

    it('rejects changing an existing action type', async function () {
      const { body: browseBody } = await agent.get('automations').expectStatus(200);

      const automationId = browseBody.automations[0].id;

      const { body: beforeBody } = await agent.get(`automations/${automationId}`).expectStatus(200);

      const existingAction = beforeBody.automations[0].actions[0];
      const changedAction =
        existingAction.type === 'wait'
          ? {
              id: existingAction.id,
              type: 'send_email',
              data: {
                email_subject: 'Changed type',
                email_lexical: JSON.stringify({
                  root: {
                    children: [],
                    direction: null,
                    format: '',
                    indent: 0,
                    type: 'root',
                    version: 1,
                  },
                }),
                email_design_setting_id: TEST_EMAIL_DESIGN_SETTING_ID,
              },
            }
          : {
              id: existingAction.id,
              type: 'wait',
              data: {
                wait_hours: 24,
              },
            };

      await agent
        .put(`automations/${automationId}`)
        .body({
          automations: [
            {
              status: 'inactive',
              actions: beforeBody.automations[0].actions.map((action) => {
                return action.id === existingAction.id ? changedAction : action;
              }),
              edges: beforeBody.automations[0].edges,
            },
          ],
        })
        .expectStatus(422)
        .expect(cacheInvalidateHeaderNotSet());

      const { body: afterBody } = await agent.get(`automations/${automationId}`).expectStatus(200);

      assert.deepEqual(afterBody, beforeBody);
    });

    it('rejects an action from another automation', async function () {
      const { body: browseBody } = await agent.get('automations').expectStatus(200);

      const automationId = browseBody.automations[0].id;
      const foreignAutomationId = browseBody.automations[1].id;

      const { body: beforeBody } = await agent.get(`automations/${automationId}`).expectStatus(200);

      const { body: foreignBody } = await agent
        .get(`automations/${foreignAutomationId}`)
        .expectStatus(200);

      const firstAction = beforeBody.automations[0].actions[0];
      const foreignAction = foreignBody.automations[0].actions[0];

      await agent
        .put(`automations/${automationId}`)
        .body({
          automations: [
            {
              status: 'inactive',
              actions: [firstAction, foreignAction],
              edges: [
                {
                  source_action_id: firstAction.id,
                  target_action_id: foreignAction.id,
                },
              ],
            },
          ],
        })
        .expectStatus(422)
        .expect(cacheInvalidateHeaderNotSet());

      const { body: afterBody } = await agent.get(`automations/${automationId}`).expectStatus(200);

      assert.deepEqual(afterBody, beforeBody);
    });

    it('rejects an edge that references another automation', async function () {
      const { body: browseBody } = await agent.get('automations').expectStatus(200);

      const automationId = browseBody.automations[0].id;
      const foreignAutomationId = browseBody.automations[1].id;

      const { body: beforeBody } = await agent.get(`automations/${automationId}`).expectStatus(200);

      const { body: foreignBody } = await agent
        .get(`automations/${foreignAutomationId}`)
        .expectStatus(200);

      const firstAction = beforeBody.automations[0].actions[0];
      const foreignAction = foreignBody.automations[0].actions[0];

      await agent
        .put(`automations/${automationId}`)
        .body({
          automations: [
            {
              status: 'inactive',
              actions: [firstAction],
              edges: [
                {
                  source_action_id: firstAction.id,
                  target_action_id: foreignAction.id,
                },
              ],
            },
          ],
        })
        .expectStatus(422)
        .expect(cacheInvalidateHeaderNotSet());

      const { body: afterBody } = await agent.get(`automations/${automationId}`).expectStatus(200);

      assert.deepEqual(afterBody, beforeBody);
    });

    it('rejects an edge that references a missing action', async function () {
      const { body: browseBody } = await agent.get('automations').expectStatus(200);

      const automationId = browseBody.automations[0].id;

      const { body: beforeBody } = await agent.get(`automations/${automationId}`).expectStatus(200);

      const firstAction = beforeBody.automations[0].actions[0];

      await agent
        .put(`automations/${automationId}`)
        .body({
          automations: [
            {
              status: 'inactive',
              actions: [firstAction],
              edges: [
                {
                  source_action_id: firstAction.id,
                  target_action_id: ObjectId().toHexString(),
                },
              ],
            },
          ],
        })
        .expectStatus(422)
        .expect(cacheInvalidateHeaderNotSet());

      const { body: afterBody } = await agent.get(`automations/${automationId}`).expectStatus(200);

      assert.deepEqual(afterBody, beforeBody);
    });

    it('rejects an edge that references a soft-deleted action', async function () {
      const { body: browseBody } = await agent.get('automations').expectStatus(200);

      const automationId = browseBody.automations[1].id;

      const { body: beforeBody } = await agent.get(`automations/${automationId}`).expectStatus(200);

      const keptAction = beforeBody.automations[0].actions[0];
      const deletedAction = beforeBody.automations[0].actions[1];

      const { body: editedBody } = await agent
        .put(`automations/${automationId}`)
        .body({
          automations: [
            {
              status: 'inactive',
              actions: [keptAction],
              edges: [],
            },
          ],
        })
        .expectStatus(200)
        .expect(cacheInvalidateHeaderNotSet());

      const editedAutomation = editedBody.automations[0];
      assert.equal(editedAutomation.actions.length, 1);
      assert.equal(editedAutomation.actions[0].id, keptAction.id);

      await agent
        .put(`automations/${automationId}`)
        .body({
          automations: [
            {
              status: 'inactive',
              actions: editedAutomation.actions,
              edges: [
                {
                  source_action_id: keptAction.id,
                  target_action_id: deletedAction.id,
                },
              ],
            },
          ],
        })
        .expectStatus(422)
        .expect(cacheInvalidateHeaderNotSet());

      const { body: afterBody } = await agent.get(`automations/${automationId}`).expectStatus(200);

      assert.deepEqual(afterBody.automations[0], editedAutomation);
    });

    it('rejects an orphaned action', async function () {
      const { body: browseBody } = await agent.get('automations').expectStatus(200);

      const automationId = browseBody.automations[0].id;

      const { body: beforeBody } = await agent.get(`automations/${automationId}`).expectStatus(200);

      const firstAction = beforeBody.automations[0].actions[0];
      const secondAction = beforeBody.automations[0].actions[1];
      const orphanedAction = beforeBody.automations[0].actions[2];

      await agent
        .put(`automations/${automationId}`)
        .body({
          automations: [
            {
              status: 'inactive',
              actions: [firstAction, secondAction, orphanedAction],
              edges: [
                {
                  source_action_id: firstAction.id,
                  target_action_id: secondAction.id,
                },
              ],
            },
          ],
        })
        .expectStatus(422)
        .expect(cacheInvalidateHeaderNotSet());

      const { body: afterBody } = await agent.get(`automations/${automationId}`).expectStatus(200);

      assert.deepEqual(afterBody, beforeBody);
    });

    it('rejects a graph with multiple heads', async function () {
      const { body: browseBody } = await agent.get('automations').expectStatus(200);

      const automationId = browseBody.automations[0].id;

      const { body: beforeBody } = await agent.get(`automations/${automationId}`).expectStatus(200);

      const firstAction = beforeBody.automations[0].actions[0];
      const secondAction = beforeBody.automations[0].actions[1];
      const thirdAction = beforeBody.automations[0].actions[2];
      const fourthAction = beforeBody.automations[0].actions[3];

      await agent
        .put(`automations/${automationId}`)
        .body({
          automations: [
            {
              status: 'inactive',
              actions: [firstAction, secondAction, thirdAction, fourthAction],
              edges: [
                {
                  source_action_id: firstAction.id,
                  target_action_id: secondAction.id,
                },
                {
                  source_action_id: thirdAction.id,
                  target_action_id: fourthAction.id,
                },
              ],
            },
          ],
        })
        .expectStatus(422)
        .expect(cacheInvalidateHeaderNotSet());

      const { body: afterBody } = await agent.get(`automations/${automationId}`).expectStatus(200);

      assert.deepEqual(afterBody, beforeBody);
    });

    it('rejects a branching graph', async function () {
      const { body: browseBody } = await agent.get('automations').expectStatus(200);

      const automationId = browseBody.automations[0].id;

      const { body: beforeBody } = await agent.get(`automations/${automationId}`).expectStatus(200);

      const firstAction = beforeBody.automations[0].actions[0];
      const secondAction = beforeBody.automations[0].actions[1];
      const thirdAction = beforeBody.automations[0].actions[2];

      await agent
        .put(`automations/${automationId}`)
        .body({
          automations: [
            {
              status: 'inactive',
              actions: [firstAction, secondAction, thirdAction],
              edges: [
                {
                  source_action_id: firstAction.id,
                  target_action_id: secondAction.id,
                },
                {
                  source_action_id: firstAction.id,
                  target_action_id: thirdAction.id,
                },
              ],
            },
          ],
        })
        .expectStatus(422)
        .expect(cacheInvalidateHeaderNotSet());

      const { body: afterBody } = await agent.get(`automations/${automationId}`).expectStatus(200);

      assert.deepEqual(afterBody, beforeBody);
    });

    it('rejects a graph with converging edges', async function () {
      const { body: browseBody } = await agent.get('automations').expectStatus(200);

      const automationId = browseBody.automations[0].id;

      const { body: beforeBody } = await agent.get(`automations/${automationId}`).expectStatus(200);

      const firstAction = beforeBody.automations[0].actions[0];
      const secondAction = beforeBody.automations[0].actions[1];
      const thirdAction = beforeBody.automations[0].actions[2];

      await agent
        .put(`automations/${automationId}`)
        .body({
          automations: [
            {
              status: 'inactive',
              actions: [firstAction, secondAction, thirdAction],
              edges: [
                {
                  source_action_id: firstAction.id,
                  target_action_id: thirdAction.id,
                },
                {
                  source_action_id: secondAction.id,
                  target_action_id: thirdAction.id,
                },
              ],
            },
          ],
        })
        .expectStatus(422)
        .expect(cacheInvalidateHeaderNotSet());

      const { body: afterBody } = await agent.get(`automations/${automationId}`).expectStatus(200);

      assert.deepEqual(afterBody, beforeBody);
    });

    it('rejects a circular graph', async function () {
      const { body: browseBody } = await agent.get('automations').expectStatus(200);

      const automationId = browseBody.automations[0].id;

      const { body: beforeBody } = await agent.get(`automations/${automationId}`).expectStatus(200);

      const firstAction = beforeBody.automations[0].actions[0];
      const secondAction = beforeBody.automations[0].actions[1];
      const thirdAction = beforeBody.automations[0].actions[2];

      await agent
        .put(`automations/${automationId}`)
        .body({
          automations: [
            {
              status: 'inactive',
              actions: [firstAction, secondAction, thirdAction],
              edges: [
                {
                  source_action_id: firstAction.id,
                  target_action_id: secondAction.id,
                },
                {
                  source_action_id: secondAction.id,
                  target_action_id: thirdAction.id,
                },
                {
                  source_action_id: thirdAction.id,
                  target_action_id: firstAction.id,
                },
              ],
            },
          ],
        })
        .expectStatus(422)
        .expect(cacheInvalidateHeaderNotSet());

      const { body: afterBody } = await agent.get(`automations/${automationId}`).expectStatus(200);

      assert.deepEqual(afterBody, beforeBody);
    });
  });

  describe('poll', function () {
    let dispatchStub: sinon.SinonStub;

    beforeEach(function () {
      dispatchStub = sinon.stub(domainEvents, 'dispatch');
    });

    it('does not poll when request lacks a token', async function () {
      await agent
        .put('automations/poll/')
        .expectStatus(401)
        .expect(cacheInvalidateHeaderNotSet())
        .matchHeaderSnapshot({
          'content-version': anyContentVersion,
          etag: anyEtag,
        })
        .matchBodySnapshot({
          errors: [
            {
              id: anyErrorId,
              message: 'Invalid token: No token found in URL',
            },
          ],
        });

      sinon.assert.notCalled(dispatchStub);
    });

    it('does not poll when request token is invalid', async function () {
      const invalidSchedulerToken = getSignedAdminToken({
        publishedAt: new Date().toISOString(),
        apiUrl: '/members/',
        key: schedulerKey,
      });

      await agent
        .put(`automations/poll/?token=${invalidSchedulerToken}`)
        .expectStatus(401)
        .expect(cacheInvalidateHeaderNotSet())
        .matchHeaderSnapshot({
          'content-version': anyContentVersion,
          etag: anyEtag,
        })
        .matchBodySnapshot({
          errors: [
            {
              id: anyErrorId,
            },
          ],
        });

      sinon.assert.notCalled(dispatchStub);
    });

    it('triggers a poll with a valid scheduler integration token', async function () {
      await agent
        .put(`automations/poll/?token=${schedulerToken}`)
        .expectStatus(204)
        .expectEmptyBody()
        .expect(cacheInvalidateHeaderNotSet())
        .matchHeaderSnapshot({
          'content-version': anyContentVersion,
          etag: anyEtag,
        });

      sinon.assert.calledOnceWithExactly(
        dispatchStub,
        sinon.match.instanceOf(StartAutomationsPollEvent),
      );
    });
  });

  describe('checkSegments', function () {
    let requestStub: sinon.SinonStub;

    beforeEach(function () {
      requestStub = sinon.stub(automationsService, 'requestSegmentEnteredCheck').resolves();
    });

    it('does not check segments when request lacks a token', async function () {
      await agent
        .put('automations/check_segments/')
        .expectStatus(401)
        .expect(cacheInvalidateHeaderNotSet())
        .matchHeaderSnapshot({
          'content-version': anyContentVersion,
          etag: anyEtag,
        })
        .matchBodySnapshot({
          errors: [
            {
              id: anyErrorId,
              message: 'Invalid token: No token found in URL',
            },
          ],
        });

      sinon.assert.notCalled(requestStub);
    });

    it('does not check segments when request token is invalid', async function () {
      const invalidSchedulerToken = getSignedAdminToken({
        publishedAt: new Date().toISOString(),
        apiUrl: '/members/',
        key: schedulerKey,
      });

      await agent
        .put(`automations/check_segments/?token=${invalidSchedulerToken}`)
        .expectStatus(401)
        .expect(cacheInvalidateHeaderNotSet())
        .matchHeaderSnapshot({
          'content-version': anyContentVersion,
          etag: anyEtag,
        })
        .matchBodySnapshot({
          errors: [
            {
              id: anyErrorId,
            },
          ],
        });

      sinon.assert.notCalled(requestStub);
    });

    it('queues a segment check with a valid scheduler integration token', async function () {
      await agent
        .put(`automations/check_segments/?token=${schedulerToken}`)
        .expectStatus(204)
        .expectEmptyBody()
        .expect(cacheInvalidateHeaderNotSet())
        .matchHeaderSnapshot({
          'content-version': anyContentVersion,
          etag: anyEtag,
        });

      sinon.assert.calledOnce(requestStub);
    });
  });
});
