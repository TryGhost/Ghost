import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import ObjectId from 'bson-objectid';
import type { Knex } from 'knex';
import { onTestFinished } from 'vitest';
// @ts-expect-error Test utilities currently lack type definitions.
import testUtils from '../../../utils';
import { fromDatabaseDate, toDatabaseDate } from '#support/database';
import { add, browse } from '../../../../core/server/services/automations/automations-api';
import { createDatabaseAutomationsRepository } from '../../../../core/server/services/automations/database-automations-repository';
import { createDatabaseAutomationsRepository2 } from '../../../../core/server/services/automations/database-automations-repository-2';
import { createAutomationsApi2 } from '../../../../core/server/services/automations/automations-api-2';
import urlUtils from '../../../../core/shared/url-utils';
import { MEMBER_WELCOME_EMAIL_SLUGS } from '../../../../core/server/services/member-welcome-emails/constants';
import { NON_EMPTY_EMAIL_LEXICAL } from '../../../utils/automations-fixtures';
const dbUtils = require('../../../utils/db-utils');

describe('database automations repository', function () {
  const knex: Knex = testUtils.knex;

  const selectedTierIds = [ObjectId().toHexString(), ObjectId().toHexString()];

  const createApi = () =>
    createAutomationsApi2({
      repository: createDatabaseAutomationsRepository2({ knex }),
      enforceActivationLimit: async () => {},
      fakeWaitHoursMultiplier: null,
      getActivationLimit: () => null,
      getSiteId: () => 'site-a',
      getTinybirdClient: () => null,
      graphDependencies: {
        defaultEmailDesignSlug: 'default',
        formatEmailLexical: (lexical) => lexical,
      },
      labs: { isSet: () => true },
      domainEvents: { dispatch: () => {} },
      urlUtils,
      validateEmailLexical: async () => true,
    });

  async function insertAutomation({
    id = ObjectId().toHexString(),
    slug = null,
    triggerTierScope = 'selected_paid',
    triggerTierIds = [],
  }: {
    id?: string;
    slug?: string | null;
    triggerTierScope?: 'free' | 'all_paid' | 'selected_paid';
    triggerTierIds?: string[];
  } = {}): Promise<string> {
    const actionId = ObjectId().toHexString();
    const now = toDatabaseDate(new Date());
    await knex('automations').insert({
      id,
      slug,
      name: `Test automation ${id}`,
      status: 'active',
      created_at: now,
      updated_at: now,
    });
    let definitions: { trigger_type: string; scope: string | null; product_id: string | null }[];
    switch (triggerTierScope) {
      case 'free':
        definitions = [{ trigger_type: 'free_signup', scope: null, product_id: null }];
        break;
      case 'all_paid':
        definitions = [
          { trigger_type: 'paid_subscription_started', scope: 'any_paid_tier', product_id: null },
        ];
        break;
      case 'selected_paid':
        definitions = [...new Set(triggerTierIds)].map((product_id) => ({
          trigger_type: 'paid_subscription_started',
          scope: 'specific_paid_tier',
          product_id,
        }));
        break;
      default:
        throw new Error(`Unexpected trigger tier scope: ${triggerTierScope satisfies never}`);
    }
    const rules = definitions.map((definition) => ({
      ...definition,
      id: ObjectId().toHexString(),
      automation_id: id,
      created_at: fromDatabaseDate(now),
      direction: null,
    }));
    if (rules.length > 0) {
      await knex('automation_trigger_rules').insert(rules);
    }
    await knex('automation_actions').insert({
      id: actionId,
      automation_id: id,
      type: 'wait',
      created_at: now,
      updated_at: now,
    });
    await knex('automation_action_revisions').insert({
      id: ObjectId().toHexString(),
      action_id: actionId,
      wait_hours: 1,
      created_at: now,
    });
    return id;
  }

  beforeAll(async function () {
    // Files share a database within a worker; start from the default fixtures.
    await dbUtils.reset({ truncate: true });
    await testUtils.setup('default')();
    await knex('products').insert(
      selectedTierIds.map((id, index) => ({
        id,
        name: index === 0 ? 'Silver' : 'Gold',
        slug: id,
        type: 'paid',
        created_at: toDatabaseDate(new Date()),
      })),
    );
  });

  async function insertMember(memberId: string): Promise<string> {
    const memberEmail = `${memberId}@example.com`;
    const now = toDatabaseDate(new Date());
    await knex('members').insert({
      id: memberId,
      uuid: randomUUID(),
      transient_id: randomUUID(),
      email: memberEmail,
      status: 'free',
      created_at: now,
      updated_at: now,
    });
    return memberEmail;
  }

  describe('browse', function () {
    it('commits welcome conversion even when the subsequent list read fails', async function () {
      const welcomeId = ObjectId().toHexString();
      const invalidId = ObjectId().toHexString();
      const now = toDatabaseDate(new Date());
      const design = await knex<{ id: string }>('email_design_settings').first('id');
      assert(design);
      const freeDefault = () =>
        knex<{ id: string }>('automations')
          .where('slug', MEMBER_WELCOME_EMAIL_SLUGS.free)
          .first('id');
      const existingFree = await freeDefault();
      onTestFinished(async () => {
        const automationIds = [welcomeId, invalidId];
        if (!existingFree) {
          const createdFree = await freeDefault();
          if (createdFree) {
            automationIds.push(createdFree.id);
          }
        }
        await knex('automation_action_revisions')
          .whereIn(
            'action_id',
            knex('automation_actions').select('id').whereIn('automation_id', automationIds),
          )
          .delete();
        await knex('automation_actions').whereIn('automation_id', automationIds).delete();
        await knex('automations').whereIn('id', automationIds).delete();
      });
      await knex('automations').insert([
        {
          id: welcomeId,
          slug: MEMBER_WELCOME_EMAIL_SLUGS.paid,
          name: 'Legacy paid welcome flow',
          status: 'inactive',
          created_at: now,
          updated_at: now,
        },
        {
          id: invalidId,
          slug: null,
          name: 'Invalid automation timestamp',
          status: 'inactive',
          created_at: now,
          updated_at: null,
        },
      ]);
      await knex('automation_trigger_rules').insert({
        id: ObjectId().toHexString(),
        automation_id: welcomeId,
        trigger_type: 'paid_subscription_started',
        scope: 'any_paid_tier',
        created_at: now,
      });
      await knex('welcome_email_automated_emails').insert({
        id: ObjectId().toHexString(),
        welcome_email_automation_id: welcomeId,
        delay_days: 0,
        subject: 'Welcome, paid member',
        lexical: null,
        email_design_setting_id: design.id,
        created_at: now,
      });

      await assert.rejects(browse(), { message: 'Invalid automation rows.' });

      const converted = await createApi().read(welcomeId);
      assert.equal(converted.actions.length, 1);
      const action = converted.actions[0];
      assert(action?.type === 'send_email');
      assert.equal(action.data.email_subject, 'Welcome, paid member');
      assert.equal(action.data.email_lexical, '');
      assert.equal(action.data.email_design_setting_id, design.id);
    });
  });

  describe('add', function () {
    it('saves a new active automation with actions and edges', async function () {
      const firstId = ObjectId().toHexString();
      const secondId = ObjectId().toHexString();
      const data: Parameters<typeof add>[0] = {
        status: 'active',
        actions: [
          { id: firstId, type: 'wait', data: { wait_hours: 1 } },
          { id: secondId, type: 'wait', data: { wait_hours: 2 } },
        ],
        edges: [{ source_action_id: firstId, target_action_id: secondId }],
        name: `Creation test ${ObjectId().toHexString()}`,
        description: 'Test description',
        trigger_rules: [
          { trigger_type: 'free_signup', scope: null, product_id: null, direction: null },
        ],
      };
      const automation = await add(data);

      try {
        assert(ObjectId.isValid(automation.id));
        assert.deepEqual(automation, {
          id: automation.id,
          slug: null,
          ...data,
          created_at: automation.created_at,
          updated_at: automation.updated_at,
        });
        assert.deepEqual(await createApi().read(automation.id), automation);
        const row = await knex('automations').where('id', automation.id).first();
        assert(row);
        assert(row.created_at);
        assert.deepEqual(row.updated_at, row.created_at);
      } finally {
        const actionIds = data.actions.map((action) => action.id);
        await knex('automation_action_edges').whereIn('source_action_id', actionIds).del();
        await knex('automation_action_revisions').whereIn('action_id', actionIds).del();
        await knex('automation_actions').whereIn('id', actionIds).del();
        await knex('automations').where('id', automation.id).del();
      }
    });

    it('rolls back the automation, trigger and actions when a graph revision cannot be inserted', async function () {
      const labelId = ObjectId().toHexString();
      await knex('labels').insert({
        id: labelId,
        name: `Creation test ${labelId}`,
        slug: `creation-test-${labelId}`,
        created_at: toDatabaseDate(new Date()),
      });
      onTestFinished(async () => {
        await knex('labels').where('id', labelId).delete();
      });

      const actionId = ObjectId().toHexString();
      const name = `Creation test ${actionId}`;
      await assert.rejects(
        add({
          name,
          description: '',
          status: 'active',
          trigger_rules: [
            {
              trigger_type: 'label_added',
              label_id: labelId,
              scope: null,
              product_id: null,
              direction: null,
            },
          ],
          actions: [
            {
              id: actionId,
              type: 'send_email',
              data: {
                email_subject: 'Welcome',
                email_lexical: NON_EMPTY_EMAIL_LEXICAL,
                email_design_setting_id: ObjectId().toHexString(),
              },
            },
          ],
          edges: [],
        }),
        { code: 'ER_NO_REFERENCED_ROW_2', message: /automation_action_revisions/ },
      );
      assert.equal(await knex('automations').where({ name }).first(), undefined);
      assert.equal(
        await knex('automation_trigger_rules').where('label_id', labelId).first(),
        undefined,
      );
      assert.equal(await knex('automation_actions').where('id', actionId).first(), undefined);
    });
  });

  describe('notify', function () {
    const automationId = ObjectId().toHexString();

    beforeAll(async function () {
      await insertAutomation({
        id: automationId,
        slug: MEMBER_WELCOME_EMAIL_SLUGS.free,
        triggerTierScope: 'free',
      });
    });

    it('excludes paid members whose tier is not selected', async function () {
      const selectedAutomationId = await insertAutomation({ triggerTierIds: selectedTierIds });
      const api = createApi();
      const memberId = ObjectId().toHexString();
      await insertMember(memberId);
      await api.notify({
        eventName: 'membership_started',
        source: 'member' as const,
        memberId,
        memberStatus: 'paid',
        previousMemberStatus: null,
        memberTierIds: [ObjectId().toHexString()],
      });
      const runs = await knex('automation_runs').where({
        automation_id: selectedAutomationId,
        member_id: memberId,
      });
      assert.equal(runs.length, 0);
    });

    it('creates one run and step when two distinct selected tiers match', async function () {
      const selectedAutomationId = await insertAutomation({ triggerTierIds: selectedTierIds });
      const api = createApi();
      const memberId = ObjectId().toHexString();
      await insertMember(memberId);
      await api.notify({
        eventName: 'membership_started',
        source: 'member' as const,
        memberId,
        memberStatus: 'paid',
        previousMemberStatus: null,
        memberTierIds: selectedTierIds,
      });
      const runs = await knex('automation_runs').where({
        automation_id: selectedAutomationId,
        member_id: memberId,
      });
      assert.equal(runs.length, 1);
      const steps = await knex('automation_run_steps').where({ automation_run_id: runs[0]?.id });
      assert.equal(steps.length, 1);
    });

    it('only triggers automations once per automation+member, even with race conditions', async function () {
      const memberId = ObjectId().toHexString();
      await insertMember(memberId);

      {
        // Lock a member.
        const memberLockTxn = await knex.transaction();
        await memberLockTxn('members').where('id', memberId).forUpdate().first('id');

        // Wait until both notifications try to lock the member.
        const bothMemberLocksRequested = Promise.withResolvers<void>();
        const timeout = setTimeout(
          () =>
            bothMemberLocksRequested.reject(new Error('Notifications did not reach member lock')),
          10_000,
        );
        let memberLockCount = 0;
        const onKnexQuery = (query: { sql: string }) => {
          if (!query.sql.includes('from `members`') || !query.sql.includes('for update')) {
            return;
          }
          memberLockCount += 1;
          if (memberLockCount === 2) {
            bothMemberLocksRequested.resolve();
          }
        };
        knex.on('query', onKnexQuery);

        // Notify the automations system twice.
        const api = createApi();
        const event = {
          eventName: 'membership_started' as const,
          source: 'member' as const,
          memberId,
          memberStatus: 'free' as const,
          previousMemberStatus: null,
          memberTierIds: [],
        };
        const notifications = Promise.all([api.notify(event), api.notify(event)]);
        notifications.catch(bothMemberLocksRequested.reject);

        try {
          await bothMemberLocksRequested.promise;
        } finally {
          clearTimeout(timeout);
          knex.removeListener('query', onKnexQuery);
          await memberLockTxn.rollback();
          await notifications;
        }
      }

      const runs = await knex('automation_runs').where({
        automation_id: automationId,
        member_id: memberId,
      });
      assert.equal(runs.length, 1);
      const steps = await knex('automation_run_steps').where('automation_run_id', runs[0].id);
      assert.equal(steps.length, 1);
    });

    it('enrolls different members concurrently without deadlocking', async function () {
      const memberIds = [ObjectId().toHexString(), ObjectId().toHexString()];
      await Promise.all(memberIds.map(insertMember));
      const api = createApi();

      // Hold the referenced automation row so both notifications reach the run lookup
      // before either can insert its run.
      const automationLockTxn = await knex.transaction();
      await automationLockTxn('automations').where('id', automationId).forUpdate().first('id');

      const bothRunLookupsFinished = Promise.withResolvers<void>();
      const timeout = setTimeout(
        () => bothRunLookupsFinished.reject(new Error('Notifications did not reach run lookup')),
        10_000,
      );
      let runLookupCount = 0;
      const onKnexQueryResponse = (_response: unknown, query: { sql: string }) => {
        if (!query.sql.includes('from `automation_runs`')) {
          return;
        }
        runLookupCount += 1;
        if (runLookupCount === 2) {
          bothRunLookupsFinished.resolve();
        }
      };
      knex.on('query-response', onKnexQueryResponse);

      const notifications = memberIds.map((memberId) =>
        api.notify({
          eventName: 'membership_started',
          source: 'member' as const,
          memberId,
          memberStatus: 'free',
          previousMemberStatus: null,
          memberTierIds: [],
        }),
      );
      const notificationResults = Promise.allSettled(notifications);

      try {
        await bothRunLookupsFinished.promise;
      } finally {
        clearTimeout(timeout);
        knex.removeListener('query-response', onKnexQueryResponse);
        await automationLockTxn.rollback();
        await notificationResults;
      }

      for (const result of await notificationResults) {
        if (result.status === 'rejected') {
          throw result.reason;
        }
      }

      const runs = await knex('automation_runs')
        .where('automation_id', automationId)
        .whereIn('member_id', memberIds);
      assert.equal(runs.length, 2);
    });
  });
});
