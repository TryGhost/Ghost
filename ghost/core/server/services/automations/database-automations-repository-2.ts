import {
  automationTriggerRuleDefinitionSchema,
  automationTriggerRuleSchema,
} from './trigger-rules';
import errors from '@tryghost/errors';
import { type Knex } from 'knex';
import { z } from 'zod';
import { DbDate, toDatabaseDate } from '#support/database';
import type { AutomationRunMember } from './automations-repository';
import type { AutomationsRepository2 } from './automations-repository-2';
import {
  actionEmailCountsRowSchema,
  actionIdentityRowSchema,
  automationRowSchema,
  currentActionRowSchema,
  idRowSchema,
  latestActionRevisionRowSchema,
  recordedRunStepRowSchema,
  recordedRunStepSchema,
  welcomeEmailRowSchema,
} from './automations-schemas';

type Connection = Knex | Knex.Transaction;

const MEMBER_SEARCH_PROBE_LIMIT = 2000;
const MEMBER_SEARCH_PREDICATE =
  "(members.name LIKE ? ESCAPE '!' OR members.email LIKE ? ESCAPE '!')";

function memberSearchPattern(query: string) {
  return `%${query.replace(/[!%_]/g, (character) => `!${character}`)}%`;
}

function isMysql(connection: Connection) {
  return ['mysql', 'mysql2'].includes(connection.client.config.client);
}

function stepDateColumn(connection: Connection, column: string) {
  return isMysql(connection)
    ? connection.ref(column)
    : connection.raw(
        "CASE WHEN typeof(??) = 'text' THEN round(unixepoch(??, 'subsec') * 1000) ELSE ?? END",
        [column, column, column],
      );
}

function whereClaimableLock(
  query: Knex.QueryBuilder,
  connection: Connection,
  staleLockCutoff: Readonly<Date>,
) {
  const cutoff = isMysql(connection)
    ? toDatabaseDate(staleLockCutoff)
    : Math.floor(staleLockCutoff.getTime() / 1000) * 1000;
  query.where((builder) => {
    builder
      .whereNull('locked_by')
      .orWhereRaw('?? < ?', [stepDateColumn(connection, 'locked_at'), cutoff]);
  });
}

function whereStepIsReady(query: Knex.QueryBuilder, connection: Connection, now: Readonly<Date>) {
  query.whereRaw('?? <= ?', [
    stepDateColumn(connection, 'ready_at'),
    isMysql(connection) ? toDatabaseDate(now) : now.getTime(),
  ]);
}

function withSearchTimeout<T extends Knex.QueryBuilder>(connection: Connection, query: T): T {
  if (isMysql(connection)) {
    query.hintComment('MAX_EXECUTION_TIME(2000)').timeout(2500, { cancel: true });
  }
  return query;
}

const actionLinkRowSchema = z.object({
  url: z.string(),
  clicked_count: z.coerce.number().int().nonnegative(),
});

const emailRecipientIdRowSchema = z.object({
  id: z.string(),
});

const emailRecipientClickRowSchema = z.object({
  id: z.string(),
  clicked_at: z.coerce.date().nullable(),
});

const nextActionRevisionRowBaseSchema = z.object({
  action_id: z.string(),
  automation_action_revision_id: z.string(),
});
const nextActionRevisionRowSchema = z.discriminatedUnion('type', [
  nextActionRevisionRowBaseSchema.extend({
    type: z.literal('wait'),
    wait_hours: z.number().int().nonnegative(),
  }),
  nextActionRevisionRowBaseSchema.extend({
    type: z.literal('send_email'),
    wait_hours: z.null(),
  }),
]);

const firstActionRevisionRowSchema = nextActionRevisionRowSchema.and(
  z.object({ automation_id: z.string() }),
);

const claimedStepBaseSchema = z.object({
  id: z.string(),
  locked_by: z.string(),
  automation_run_id: z.string(),
  automation_id: z.string(),
  automation_status: z.enum(['active', 'inactive', 'archived']),
  member_id: z.string().nullable(),
  member_email: z.string(),
  action_id: z.string(),
  automation_action_revision_id: z.string(),
  ready_at: DbDate,
  priority: z.number(),
  step_attempts: z.number(),
});

const claimedStepSchema = z.discriminatedUnion('type', [
  claimedStepBaseSchema.extend({
    type: z.literal('wait'),
    wait_hours: z.number(),
  }),
  claimedStepBaseSchema.extend({
    type: z.literal('send_email'),
    email_subject: z.string(),
    email_lexical: z.string(),
    email_design_setting_id: z.string().nullable(),
  }),
]);

const recordedRunRowSchema = z.object({
  id: z.string(),
  automation_id: z.string(),
  created_at: DbDate,
  member_id: z.string().nullable(),
  member_name: z.string().nullable(),
  member_email: z.string().nullable(),
});

const invalidRunHistoryError = () =>
  new errors.InternalServerError({ message: 'Invalid automation run history.' });

const selectExists = async (connection: Connection, query: Knex.QueryBuilder): Promise<boolean> => {
  const row = await connection
    .select<{ exists: boolean | number | string }>(connection.raw('exists ? as `exists`', [query]))
    .first();
  return Boolean(Number(row?.exists));
};

const applyMembershipStartedFilters = (
  query: Knex.QueryBuilder,
  connection: Connection,
  {
    memberStatus,
    memberTierIds,
  }: Extract<
    Parameters<AutomationsRepository2<Connection>['findFirstActionRevisions']>[1],
    { eventName: 'membership_started' }
  >,
): void => {
  query.whereExists(
    connection('automation_trigger_rules as rule')
      .select(1)
      .where('rule.automation_id', connection.ref('automation.id'))
      .where((builder) => {
        switch (memberStatus) {
          case 'free':
            builder.where('rule.trigger_type', 'free_signup');
            break;
          case 'paid':
            builder.where('rule.trigger_type', 'paid_subscription_started').where((paid) => {
              paid.where('rule.scope', 'any_paid_tier');
              if (memberTierIds.length > 0) {
                paid.orWhere((specific) =>
                  specific
                    .where('rule.scope', 'specific_paid_tier')
                    .whereIn('rule.product_id', memberTierIds),
                );
              }
            });
            break;
          default: {
            const _exhaustive: never = memberStatus;
            throw new errors.InternalServerError({
              message: `Unexpected member status: ${_exhaustive}`,
            });
          }
        }
      }),
  );
};

const applyPaidSubscriptionChangedFilters = (
  query: Knex.QueryBuilder,
  connection: Connection,
  {
    memberStatus,
    memberTierIds,
    previousMemberTierIds,
  }: Extract<
    Parameters<AutomationsRepository2<Connection>['findFirstActionRevisions']>[1],
    { eventName: 'paid_subscription_changed' }
  >,
): void => {
  const lostTierIds = previousMemberTierIds.filter((id) => !memberTierIds.includes(id));
  if (lostTierIds.length === 0) {
    // If no tiers were lost, no paid subscription change triggers will match.
    query.whereRaw('FALSE');
    return;
  }

  const gainedTierIds = memberTierIds.filter((id) => !previousMemberTierIds.includes(id));

  // Is there a matching "from" rule?
  query.whereExists(
    connection('automation_trigger_rules as rule')
      .select(1)
      .where('rule.automation_id', connection.ref('automation.id'))
      .where('rule.trigger_type', 'paid_subscription_changed')
      .where('rule.direction', 'from')
      .where((from) => {
        from.whereIn('rule.product_id', lostTierIds);
        from.orWhere((anyPaid) => {
          anyPaid
            .where('rule.scope', 'any_paid_tier')
            // Don't include "from" rules if they overlap with "to" rules.
            .whereNotExists(
              connection('automation_trigger_rules as previous_destination')
                .select(1)
                .where('previous_destination.automation_id', connection.ref('automation.id'))
                .where('previous_destination.trigger_type', 'paid_subscription_changed')
                .where('previous_destination.direction', 'to')
                .whereIn('previous_destination.product_id', previousMemberTierIds),
            );
        });
      }),
  );

  // Is there a matching "to" rule?
  query.whereExists(
    connection('automation_trigger_rules as destination')
      .select(1)
      .where('destination.automation_id', connection.ref('automation.id'))
      .where('destination.trigger_type', 'paid_subscription_changed')
      .where('destination.direction', 'to')
      .where((to) => {
        to.whereIn('destination.product_id', gainedTierIds);
        if (memberStatus === 'free' && memberTierIds.length === 0) {
          to.orWhere('destination.scope', 'free');
        }
      }),
  );
};

const labelAddedRules = (connection: Connection, labelId: string) =>
  connection('automation_trigger_rules as rule')
    .select(1)
    .where('rule.trigger_type', 'label_added')
    .where('rule.label_id', labelId);

const applyLabelAddedFilters = (
  query: Knex.QueryBuilder,
  connection: Connection,
  {
    labelId,
  }: Extract<
    Parameters<AutomationsRepository2<Connection>['findFirstActionRevisions']>[1],
    { eventName: 'label_added' }
  >,
): void => {
  query.whereExists(
    labelAddedRules(connection, labelId).where(
      'rule.automation_id',
      connection.ref('automation.id'),
    ),
  );
};

/**
 * Create a database-backed automations repository. See `AutomationsRepository2`
 * for details on what should (and should not) be in here.
 *
 * NOTE: `createDatabaseAutomationsRepository2` will soon subsume `createDatabaseAutomationsRepository`. See NY-1704.
 */
export const createDatabaseAutomationsRepository2 = ({
  knex,
}: Readonly<{
  knex: Knex;
}>) => {
  return {
    async automationExists(connection, automationId) {
      return !!(await connection('automations').where({ id: automationId }).first('id'));
    },

    async automationHasAction(connection, automationId, actionId) {
      return !!(await connection('automation_actions')
        .where({ id: actionId, automation_id: automationId })
        .whereNull('deleted_at')
        .first('id'));
    },

    async automationHasAnyActions(connection, automationId) {
      return !!(await connection('automation_actions')
        .where('automation_id', automationId)
        .first('id'));
    },

    async automationHasUndeletedActions(connection, automationId) {
      return !!(await connection('automation_actions')
        .where('automation_id', automationId)
        .whereNull('deleted_at')
        .first('id'));
    },

    async cancelPendingSteps(connection, automationId, now, staleLockCutoff) {
      const timestamp = toDatabaseDate(now);
      await connection('automation_run_steps')
        .update({
          status: 'automation disabled',
          finished_at: timestamp,
          updated_at: timestamp,
          locked_by: null,
          locked_at: null,
        })
        .where('status', 'pending')
        .whereIn(
          'automation_run_id',
          connection('automation_runs').select('id').where('automation_id', automationId),
        )
        .modify(whereClaimableLock, connection, staleLockCutoff);
    },

    async clearLabelReferences(connection, labelId) {
      await connection('automation_trigger_rules')
        .where('label_id', labelId)
        .update({ label_id: null });
    },

    async deleteAutomationEdges(connection, automationId) {
      await connection('automation_action_edges')
        .delete()
        .whereIn(
          'source_action_id',
          connection('automation_actions').select('id').where('automation_id', automationId),
        );
    },

    async deleteTriggerRules(connection, automationId) {
      await connection('automation_trigger_rules').where('automation_id', automationId).delete();
    },

    async fetchAndLockMembers(connection, memberIds) {
      const ids = [...new Set(memberIds)];
      if (ids.length === 0) {
        return [];
      }
      const rows = await connection('members')
        .select('id', 'email')
        .whereIn('id', ids)
        .orderBy('id')
        .forUpdate();
      return z.array(z.object({ id: z.string(), email: z.string() })).parse(rows);
    },

    async findAutomatedEmailRecipientsByMailgunIds(connection, mailgunMessageIds) {
      if (mailgunMessageIds.length === 0) {
        return [];
      }
      return await connection('automated_email_recipients')
        .select('id', 'mailgun_message_id', 'automation_action_revision_id')
        .whereNotNull('automation_action_revision_id')
        .whereIn('mailgun_message_id', mailgunMessageIds);
    },

    async findAutomationIdBySlug(connection, slug) {
      const row: unknown = await connection('automations').where({ slug }).first('id');
      return row === undefined ? null : idRowSchema.parse(row).id;
    },

    async findAutomationMemberEnrollments(connection, automationIds, memberIds) {
      if (automationIds.length === 0 || memberIds.length === 0) {
        return [];
      }
      const rows = await connection('automation_runs')
        .distinct('automation_id', 'member_id')
        .whereIn('automation_id', automationIds)
        .whereIn('member_id', memberIds);
      return z.array(z.object({ automation_id: z.string(), member_id: z.string() })).parse(rows);
    },

    async findConvertibleActiveWelcomeAutomationIds(connection, slugs) {
      const rows: unknown[] = await connection('automations')
        .select('id')
        .whereIn('slug', slugs)
        .where('status', 'active')
        .whereNotExists(
          connection('automation_actions')
            .select('id')
            .where('automation_id', connection.ref('automations.id')),
        )
        .whereExists(
          connection('welcome_email_automated_emails')
            .select('id')
            .where('welcome_email_automation_id', connection.ref('automations.id')),
        );
      return rows.map((row) => idRowSchema.parse(row).id);
    },

    async findEmailDesignSettingIdBySlug(connection, slug) {
      const row: unknown = await connection('email_design_settings')
        .select('id')
        .where({ slug })
        .first();
      return row === undefined ? null : idRowSchema.parse(row).id;
    },

    async findEmailRecipientForClick(
      connection,
      { automationActionRevisionId, automationRunStepId, memberId },
    ) {
      const row = await connection('automated_email_recipients')
        .select('id', 'clicked_at')
        .where({
          automation_action_revision_id: automationActionRevisionId,
          automation_run_step_id: automationRunStepId,
          member_id: memberId,
          track_clicks: true,
        })
        .orderByRaw('clicked_at IS NULL ASC')
        .orderBy('id', 'asc')
        .forUpdate()
        .first();
      return row === undefined ? undefined : emailRecipientClickRowSchema.parse(row);
    },

    async findFirstActionRevisions(connection, options) {
      const rows: unknown[] = await connection('automations as automation')
        .select(
          'automation.id as automation_id',
          'actions.id as action_id',
          'revisions.id as automation_action_revision_id',
          'actions.type as type',
          'revisions.wait_hours as wait_hours',
        )
        .innerJoin('automation_actions as actions', 'actions.automation_id', 'automation.id')
        .innerJoin('automation_action_revisions as revisions', 'revisions.action_id', 'actions.id')
        .modify((query) => {
          switch (options.eventName) {
            case 'membership_started':
              applyMembershipStartedFilters(query, connection, options);
              break;
            case 'paid_subscription_changed':
              applyPaidSubscriptionChangedFilters(query, connection, options);
              break;
            case 'label_added':
              applyLabelAddedFilters(query, connection, options);
              break;
            default: {
              const _exhaustive: never = options;
              throw new errors.InternalServerError({
                message: `Unexpected automation event: ${_exhaustive}`,
              });
            }
          }
        })
        .where('automation.status', 'active')
        .whereNull('actions.deleted_at')
        .whereNotExists(
          connection('automation_action_edges as edge')
            .select('edge.target_action_id')
            .innerJoin(
              'automation_actions as source_actions',
              'source_actions.id',
              'edge.source_action_id',
            )
            .whereNull('source_actions.deleted_at')
            .where('edge.target_action_id', connection.ref('actions.id')),
        )
        .where(
          'revisions.created_at',
          connection('automation_action_revisions')
            .max('created_at')
            .where('action_id', connection.ref('actions.id')),
        )
        .orderBy(['actions.created_at', 'actions.id']);
      return rows.map((row) => firstActionRevisionRowSchema.parse(row));
    },

    async findFirstWelcomeEmail(connection, automationId) {
      const row: unknown = await connection('welcome_email_automated_emails')
        .select('subject', 'lexical', 'email_design_setting_id')
        .where('welcome_email_automation_id', automationId)
        .orderBy(['created_at', 'id'])
        .first();
      return row === undefined ? null : welcomeEmailRowSchema.parse(row);
    },

    async findNextActionRevision(connection, sourceActionId, automationRunId) {
      const row = await connection('automation_action_edges as edge')
        .select(
          'action.id as action_id',
          'revision.id as automation_action_revision_id',
          'action.type as type',
          'revision.wait_hours as wait_hours',
        )
        .innerJoin('automation_actions as action', 'action.id', 'edge.target_action_id')
        .innerJoin('automation_action_revisions as revision', 'revision.action_id', 'action.id')
        .where('edge.source_action_id', sourceActionId)
        .whereExists(function () {
          this.select(connection.raw('1'))
            .from('automation_runs as run')
            .innerJoin('automations as automation', 'automation.id', 'run.automation_id')
            .where('run.id', automationRunId)
            .where('automation.status', 'active');
        })
        .whereNull('action.deleted_at')
        .where(
          'revision.created_at',
          connection('automation_action_revisions')
            .max('created_at')
            .where('action_id', connection.ref('action.id')),
        )
        .orderBy('revision.created_at', 'desc')
        .orderBy('revision.id', 'desc')
        .first();

      return row ? nextActionRevisionRowSchema.parse(row) : null;
    },

    async findNextPendingReadyAt(trx, staleLockCutoff) {
      const [readyAt] = await trx('automation_run_steps')
        .where('status', 'pending')
        .modify(whereClaimableLock, trx, staleLockCutoff)
        .orderByRaw('?? ASC', [stepDateColumn(trx, 'ready_at')])
        .limit(1)
        .pluck('ready_at');
      return readyAt === undefined ? null : DbDate.parse(readyAt);
    },

    async findReadyStepIds(trx, { limit, now, staleLockCutoff }) {
      return await trx<{ id: string }>('automation_run_steps')
        .where('status', 'pending')
        .modify(whereStepIsReady, trx, now)
        .modify(whereClaimableLock, trx, staleLockCutoff)
        .orderBy('priority')
        .orderByRaw('?? ASC, ?? ASC', [
          stepDateColumn(trx, 'ready_at'),
          stepDateColumn(trx, 'created_at'),
        ])
        .orderBy('id')
        .limit(limit)
        .pluck('id');
    },

    async findRunWithMember(connection, automationId, runId) {
      const row = await connection('automation_runs as runs')
        .leftJoin('members', 'members.id', 'runs.member_id')
        .where({ 'runs.id': runId, 'runs.automation_id': automationId })
        .select(
          'runs.id',
          'runs.automation_id',
          'runs.created_at',
          'members.id as member_id',
          'members.name as member_name',
          'members.email as member_email',
        )
        .first();
      if (!row) {
        return null;
      }
      const parsed = recordedRunRowSchema.safeParse(row);
      if (!parsed.success) {
        throw invalidRunHistoryError();
      }
      const run = parsed.data;
      return {
        id: run.id,
        automation_id: run.automation_id,
        created_at: run.created_at,
        member:
          run.member_id && run.member_email
            ? { id: run.member_id, name: run.member_name, email: run.member_email }
            : null,
      };
    },

    async getActionLinks(connection, actionId) {
      const rows = await connection('redirects as redirects')
        .countDistinct({ clicked_count: 'members_click_events.member_id' })
        .select(connection.raw('MIN(??) as ??', ['redirects.to', 'url']))
        .innerJoin(
          'automation_action_revisions as revisions',
          'revisions.id',
          'redirects.automation_action_revision_id',
        )
        .leftJoin('members_click_events', 'members_click_events.redirect_id', 'redirects.id')
        .where('revisions.action_id', actionId)
        .whereNotNull('redirects.to_hash')
        .groupBy('redirects.to_hash')
        .orderBy('clicked_count', 'desc')
        .orderBy('url', 'asc');
      return z.array(actionLinkRowSchema).parse(rows);
    },

    async getMemberEnrollments(connection, memberId) {
      const ids = await connection('automation_runs')
        .distinct()
        .where('member_id', memberId)
        .pluck('automation_id');
      return z.array(z.string()).parse(ids);
    },

    async getNumberOfAutomations(connection) {
      const result = await connection('automations').count({ count: '*' }).first();
      return Number(result?.count ?? 0);
    },

    async getRunMembers(connection, automationId, runIds, search) {
      const members = new Map<string, AutomationRunMember | null>();
      const batchSize = isMysql(connection) ? 5000 : 500;
      for (let offset = 0; offset < runIds.length; offset += batchSize) {
        const lookup = connection('automation_runs as runs')
          .leftJoin('members', 'members.id', 'runs.member_id')
          .where('runs.automation_id', automationId)
          .whereIn('runs.id', runIds.slice(offset, offset + batchSize))
          .select<
            { run_id: string; id: string | null; name: string | null; email: string | null }[]
          >('runs.id as run_id', 'members.id', 'members.name', 'members.email');
        if (search !== undefined) {
          const pattern = memberSearchPattern(search);
          lookup.whereRaw(MEMBER_SEARCH_PREDICATE, [pattern, pattern]);
        }
        for (const row of await withSearchTimeout(connection, lookup)) {
          members.set(
            row.run_id,
            row.id && row.email ? { id: row.id, name: row.name, email: row.email } : null,
          );
        }
      }
      return members;
    },

    async getTriggerRulesForAutomations(trx, automationIds) {
      if (!automationIds.length) {
        return [];
      }
      const rules = await trx('automation_trigger_rules')
        .select(
          'id',
          'automation_id',
          'created_at',
          'trigger_type',
          'scope',
          'product_id',
          'direction',
          'label_id',
        )
        .whereIn('automation_id', automationIds);
      return rules.map((rule) => automationTriggerRuleSchema.parse(rule));
    },

    async hasActiveLabelAddedTrigger(connection, labelId) {
      return await selectExists(
        connection,
        labelAddedRules(connection, labelId)
          .join('automations as automation', 'automation.id', 'rule.automation_id')
          .where('automation.status', 'active'),
      );
    },

    async hasActiveLabelAutomation(connection, labelId) {
      const active = await connection('automations')
        .join('automation_trigger_rules as rules', 'rules.automation_id', 'automations.id')
        .where('rules.label_id', labelId)
        .where('automations.status', 'active')
        .select('automations.id')
        .orderBy('automations.id')
        .forUpdate()
        .first();
      return Boolean(active);
    },

    async incrementEmailClickedCount(connection, revisionId) {
      await connection('automation_action_revisions')
        .where({ id: revisionId })
        .update({ email_clicked_count: connection.raw('COALESCE(email_clicked_count, 0) + 1') });
    },

    async incrementEmailOpenedCount(connection, actionRevisionId, count) {
      await connection('automation_action_revisions')
        .where('id', actionRevisionId)
        .update(
          'email_opened_count',
          connection.raw('COALESCE(email_opened_count, 0) + ?', [count]),
        );
    },

    async incrementEmailSentCount(connection, revisionId) {
      await connection('automation_action_revisions')
        .where('id', revisionId)
        .update({ email_sent_count: connection.raw('COALESCE(email_sent_count, 0) + 1') });
    },

    async insertActionEdges(connection, edges) {
      if (edges.length > 0) {
        await connection('automation_action_edges').insert(
          edges.map((edge) => ({
            source_action_id: edge.source_action_id,
            target_action_id: edge.target_action_id,
          })),
        );
      }
    },

    async insertActionRevisions(connection, toInsert) {
      if (toInsert.length > 0) {
        await connection('automation_action_revisions').insert(toInsert);
      }
    },

    async insertActions(connection, toInsert) {
      if (toInsert.length > 0) {
        await connection('automation_actions').insert(toInsert);
      }
    },

    async insertAutomation(connection, row) {
      await connection('automations').insert(row);
    },

    async insertAutomationIfSlugMissing(connection, row) {
      await connection('automations').insert(row).onConflict('slug').ignore();
    },

    async insertEmailRecipient(connection, toInsert) {
      await connection('automated_email_recipients').insert({
        ...toInsert,
        created_at: toDatabaseDate(toInsert.created_at),
        updated_at: toDatabaseDate(toInsert.updated_at),
      });
    },

    async insertRunSteps(connection, toInsert) {
      if (toInsert.length > 0) {
        await connection('automation_run_steps').insert([...toInsert]);
      }
    },

    async insertRuns(connection, toInsert) {
      if (toInsert.length > 0) {
        await connection('automation_runs').insert([...toInsert]);
      }
    },

    async insertTriggerRules(connection, toInsert) {
      if (toInsert.length > 0) {
        await connection('automation_trigger_rules').insert(toInsert);
      }
    },

    async isAutomationActiveForRunStep(connection, runStepId) {
      const query = connection('automation_run_steps as step')
        .select(connection.raw('1'))
        .innerJoin('automation_runs as run', 'run.id', 'step.automation_run_id')
        .innerJoin('automations as automation', 'automation.id', 'run.automation_id')
        .where('step.id', runStepId)
        .where('automation.status', 'active');
      return await selectExists(connection, query);
    },

    async loadActionEmailCounts(connection, actionIds) {
      if (actionIds.length === 0) {
        return new Map();
      }

      const rows: unknown = await connection('automation_action_revisions')
        .select('action_id')
        .sum({
          email_clicked_count: 'email_clicked_count',
          email_sent_count: 'email_sent_count',
          email_opened_count: 'email_opened_count',
        })
        .whereIn('action_id', actionIds)
        .groupBy('action_id');

      const counts = z.array(actionEmailCountsRowSchema).safeParse(rows);
      if (!counts.success) {
        throw new errors.InternalServerError({
          message: 'Invalid automation action email counts.',
        });
      }
      return new Map(
        counts.data.map(({ action_id: actionId, ...emailCounts }) => [actionId, emailCounts]),
      );
    },

    async loadAutomation(connection, automationId) {
      const row: unknown = await connection('automations')
        .select('id', 'slug', 'name', 'description', 'status', 'created_at', 'updated_at')
        .where('id', automationId)
        .first();
      if (row === undefined) {
        return null;
      }
      const automation = automationRowSchema.safeParse(row);
      if (!automation.success) {
        throw new errors.InternalServerError({ message: `Invalid automation "${automationId}".` });
      }
      return automation.data;
    },

    async loadAutomations(connection) {
      const rows: unknown = await connection('automations')
        .select('id', 'slug', 'name', 'description', 'status', 'created_at', 'updated_at')
        .orderBy('created_at', 'desc')
        .orderBy('id', 'desc');
      const automations = z.array(automationRowSchema).safeParse(rows);
      if (!automations.success) {
        throw new errors.InternalServerError({ message: 'Invalid automation rows.' });
      }
      return automations.data;
    },

    async loadCurrentActions(connection, automationId) {
      const rows: Record<string, unknown>[] = await connection('automation_actions as a')
        .select(
          'a.id as id',
          'a.type as type',
          'r.wait_hours as wait_hours',
          'r.email_subject as email_subject',
          'r.email_lexical as email_lexical',
          'r.email_design_setting_id as email_design_setting_id',
        )
        .innerJoin('automation_action_revisions as r', 'r.action_id', 'a.id')
        .where('a.automation_id', automationId)
        .whereNull('a.deleted_at')
        .where(
          'r.created_at',
          connection('automation_action_revisions')
            .max('created_at')
            .where('action_id', connection.ref('a.id')),
        )
        .orderBy(['a.created_at', 'a.id']);
      return rows.map((row) => {
        const action = currentActionRowSchema.safeParse(row);
        if (action.success) {
          return action.data;
        }
        if (typeof row.id === 'string' && typeof row.type === 'string') {
          for (const {
            path: [field],
          } of action.error.issues) {
            if (typeof field === 'string' && (row[field] === null || row[field] === undefined)) {
              throw new errors.InternalServerError({
                message: `Automation action "${row.id}" of type "${row.type}" is missing required revision field "${field}".`,
              });
            }
          }
        }
        const actionName = typeof row.id === 'string' ? ` "${row.id}"` : '';
        throw new errors.InternalServerError({
          message: `Invalid automation action${actionName}.`,
        });
      });
    },

    async loadEdgeRows(connection, automationId) {
      return await connection('automation_action_edges as e')
        .select('e.source_action_id', 'e.target_action_id')
        .innerJoin('automation_actions as source_action', (join) => {
          join.on('source_action.id', 'e.source_action_id').onNull('source_action.deleted_at');
        })
        .innerJoin('automation_actions as target_action', (join) => {
          join
            .on('target_action.id', 'e.target_action_id')
            .onNull('target_action.deleted_at')
            .on('target_action.automation_id', 'source_action.automation_id');
        })
        .where('source_action.automation_id', automationId)
        .orderBy(['e.source_action_id', 'e.target_action_id']);
    },

    async loadExistingActionIds(connection, actionIds) {
      if (actionIds.length === 0) {
        return [];
      }
      const rows: unknown = await connection('automation_actions')
        .select('id')
        .whereIn('id', actionIds);
      return z
        .array(idRowSchema)
        .parse(rows)
        .map(({ id }) => id);
    },

    async loadLatestActionRevisions(connection, actionIds) {
      if (actionIds.length === 0) {
        return [];
      }

      const latestRevisionDates = connection('automation_action_revisions')
        .select('action_id')
        .max({ created_at: 'created_at' })
        .whereIn('action_id', actionIds)
        .groupBy('action_id')
        .as('latest_revision_dates');

      const rows: unknown = await connection('automation_action_revisions as revision')
        .select(
          'revision.action_id',
          'revision.created_at',
          'revision.wait_hours',
          'revision.email_subject',
          'revision.email_lexical',
          'revision.email_design_setting_id',
        )
        .innerJoin(latestRevisionDates, function () {
          this.on('revision.action_id', 'latest_revision_dates.action_id').andOn(
            'revision.created_at',
            'latest_revision_dates.created_at',
          );
        });
      return z.array(latestActionRevisionRowSchema).parse(rows);
    },

    async loadLockedSteps(trx, candidateIds, lockId) {
      const rows = await trx('automation_run_steps as step')
        .select(
          'step.id as id',
          'step.locked_by as locked_by',
          'step.automation_run_id as automation_run_id',
          'run.automation_id as automation_id',
          'automation.status as automation_status',
          'run.member_id as member_id',
          'run.member_email as member_email',
          'action.id as action_id',
          'revision.id as automation_action_revision_id',
          'action.type as type',
          'step.ready_at as ready_at',
          'step.priority as priority',
          'step.step_attempts as step_attempts',
          'revision.wait_hours as wait_hours',
          'revision.email_subject as email_subject',
          'revision.email_lexical as email_lexical',
          'revision.email_design_setting_id as email_design_setting_id',
        )
        .innerJoin('automation_runs as run', 'run.id', 'step.automation_run_id')
        .innerJoin('automations as automation', 'automation.id', 'run.automation_id')
        .innerJoin(
          'automation_action_revisions as revision',
          'revision.id',
          'step.automation_action_revision_id',
        )
        .innerJoin('automation_actions as action', 'action.id', 'revision.action_id')
        .whereIn('step.id', candidateIds)
        .where('step.locked_by', lockId)
        .orderBy('step.priority')
        .orderByRaw('?? ASC, ?? ASC', [
          stepDateColumn(trx, 'step.ready_at'),
          stepDateColumn(trx, 'step.created_at'),
        ])
        .orderBy('step.id');
      return rows.map((row) => claimedStepSchema.parse(row));
    },

    async loadRecordedRunSteps(connection, automationId, runId) {
      // Scope revision content to this automation before joining it to recorded steps.
      const revisions = connection('automation_action_revisions as revisions')
        .join('automation_actions as actions', 'actions.id', 'revisions.action_id')
        .where('actions.automation_id', automationId)
        .select('revisions.*', 'actions.type as action_type');
      const rows = await connection('automation_run_steps as steps')
        .leftJoin(revisions.as('revisions'), 'revisions.id', 'steps.automation_action_revision_id')
        .where('steps.automation_run_id', runId)
        .select(
          'steps.id',
          'steps.automation_action_revision_id',
          'steps.created_at',
          'steps.updated_at',
          'steps.ready_at',
          'steps.started_at',
          'steps.finished_at',
          'steps.status',
          'revisions.action_id',
          'revisions.action_type',
          'revisions.id as revision_id',
          'revisions.wait_hours',
          'revisions.email_subject',
          'revisions.email_lexical',
          // A retry can leave more than one recipient record. Read the first
          // successful send/delivery without duplicating the recorded step or
          // exposing recipient identity. Both the step and revision must match.
          ...Object.entries({
            created_at: 'email_sent_at',
            delivered_at: 'email_delivered_at',
          }).map(([column, alias]) =>
            connection('automated_email_recipients as recipient')
              .min(`recipient.${column}`)
              .where('recipient.automation_run_step_id', connection.ref('steps.id'))
              .where('recipient.automation_action_revision_id', connection.ref('revisions.id'))
              .where('revisions.action_type', 'send_email')
              .as(alias),
          ),
        )
        .orderBy('steps.created_at', 'asc')
        .orderBy('steps.id', 'asc');
      const parsed = z.array(recordedRunStepRowSchema).safeParse(rows);
      if (!parsed.success) {
        throw invalidRunHistoryError();
      }
      return parsed.data.map((row) => {
        const step = recordedRunStepSchema.safeParse(row);
        if (step.success) {
          return step.data;
        }
        const field = step.error.issues[0]?.path[0];
        if (field === 'wait_hours' || field === 'email_subject' || field === 'email_lexical') {
          throw new errors.InternalServerError({
            message: `Automation action "${row.action_id}" of type "${row.action_type}" is missing required revision field "${field}".`,
          });
        }
        throw invalidRunHistoryError();
      });
    },

    async loadTriggerRuleDefinitions(connection, automationId) {
      const rules = await connection('automation_trigger_rules')
        .select('trigger_type', 'scope', 'product_id', 'direction', 'label_id')
        .where('automation_id', automationId)
        .orderBy(['product_id', 'direction']);
      return rules.map((rule) => automationTriggerRuleDefinitionSchema.parse(rule));
    },

    async loadUndeletedActions(connection, automationId) {
      const rows: unknown = await connection('automation_actions')
        .select('id', 'type')
        .where('automation_id', automationId)
        .whereNull('deleted_at');
      return z.array(actionIdentityRowSchema).parse(rows);
    },

    async lockActionRevisions(connection, revisionIds) {
      const ids = [...new Set(revisionIds)];
      if (ids.length === 0) {
        return;
      }
      await connection('automation_action_revisions')
        .select('id')
        .whereIn('id', ids)
        .orderBy('id')
        .forUpdate();
    },

    async lockAutomation(connection, automationId) {
      await connection('automations').select('id').where('id', automationId).forUpdate().first();
    },

    async lockAutomationChanges(connection) {
      // The existing site_uuid row gives automation edits and label deletion one
      // shared lock, preventing publication while a trigger label is being deleted.
      // Enrollment and email execution do not take this lock.
      const site = await connection('settings')
        .select('id')
        .where('key', 'site_uuid')
        .forUpdate()
        .first();
      if (!site) {
        throw new errors.InternalServerError({
          message: 'Cannot lock automation changes: site UUID setting is missing.',
        });
      }
    },

    async lockNotYetOpenedEmailRecipients(connection, automatedEmailRecipientIds) {
      if (automatedEmailRecipientIds.length === 0) {
        return new Set<string>();
      }
      const rows: unknown[] = await connection('automated_email_recipients')
        .select('id')
        .whereIn('id', automatedEmailRecipientIds)
        .whereNull('opened_at')
        .forUpdate();
      return new Set(rows.map((row) => emailRecipientIdRowSchema.parse(row).id));
    },

    async lockPaidTiers(connection, tierIds, status) {
      const query = connection('products')
        .select('id')
        .whereIn('id', tierIds)
        .where('type', 'paid');
      if (status === 'active') {
        query.where('active', true);
      }
      const rows: unknown[] = await query.orderBy('id').forUpdate();
      return rows.map((row) => idRowSchema.parse(row).id);
    },

    async lockReadySteps(trx, { candidateIds, lockId, now, staleLockCutoff }) {
      const nowString = toDatabaseDate(now);
      await trx('automation_run_steps')
        .update({
          locked_by: lockId,
          locked_at: nowString,
          started_at: nowString,
          updated_at: nowString,
        })
        .increment('step_attempts', 1)
        .whereIn('id', candidateIds)
        .where('status', 'pending')
        .modify(whereStepIsReady, trx, now)
        .modify(whereClaimableLock, trx, staleLockCutoff);
    },

    async lockTriggerLabel(connection, labelId) {
      const row: unknown = await connection('labels')
        .select('id')
        .where('id', labelId)
        .forUpdate()
        .first();
      return row === undefined ? null : idRowSchema.parse(row).id;
    },

    async probeMemberSearch(connection, automationId, query) {
      if (!isMysql(connection)) {
        return null;
      }
      const pattern = memberSearchPattern(query);
      const rows = await withSearchTimeout(
        connection,
        connection('members')
          .join('automation_runs as runs', 'runs.member_id', 'members.id')
          .where('runs.automation_id', automationId)
          .whereRaw(MEMBER_SEARCH_PREDICATE, [pattern, pattern])
          .select<{ id: string }[]>('runs.id')
          .limit(MEMBER_SEARCH_PROBE_LIMIT + 1),
      );
      return rows.length <= MEMBER_SEARCH_PROBE_LIMIT ? rows.map((row) => row.id) : null;
    },

    async setAutomationStatuses(connection, automationIds, status) {
      if (automationIds.length > 0) {
        await connection('automations').whereIn('id', automationIds).update({ status });
      }
    },

    async setEmailRecipientClickedAt(connection, recipientId, clickedAt) {
      const updated = await connection('automated_email_recipients')
        .where({ id: recipientId })
        .whereNull('clicked_at')
        .update({ clicked_at: clickedAt });
      return updated > 0;
    },

    async setEmailRecipientDeliveredAndOpenedAt(
      connection,
      automatedEmailRecipientId,
      { deliveredAt, openedAt },
    ) {
      if (!deliveredAt && !openedAt) {
        return;
      }
      const updates: { delivered_at?: Knex.Raw; opened_at?: Knex.Raw } = {};
      if (deliveredAt) {
        updates.delivered_at = connection.raw(
          'CASE WHEN delivered_at IS NULL OR delivered_at > ? THEN ? ELSE delivered_at END',
          [deliveredAt, deliveredAt],
        );
      }
      if (openedAt) {
        updates.opened_at = connection.raw(
          'CASE WHEN opened_at IS NULL OR opened_at > ? THEN ? ELSE opened_at END',
          [openedAt, openedAt],
        );
      }
      await connection('automated_email_recipients')
        .where('id', automatedEmailRecipientId)
        .update(updates);
    },

    async softDeleteActions(connection, actionIds, deletedAt) {
      if (actionIds.length > 0) {
        const timestamp = toDatabaseDate(deletedAt);
        await connection('automation_actions')
          .update({ deleted_at: timestamp, updated_at: timestamp })
          .whereIn('id', actionIds);
      }
    },

    async updateAutomation(
      connection,
      automationId,
      { name, description, status, updated_at: updatedAt },
    ) {
      await connection('automations')
        .where('id', automationId)
        .update({ name, description, status, updated_at: updatedAt });
    },

    async updateLockedRunStep(connection, step, changes) {
      const statusChanges =
        changes.status === 'pending'
          ? {
              status: changes.status,
              started_at: changes.started_at,
              finished_at: changes.finished_at,
              ready_at: toDatabaseDate(changes.ready_at),
              ...(changes.step_attempts === undefined
                ? {}
                : { step_attempts: changes.step_attempts }),
            }
          : {
              status: changes.status,
              finished_at: toDatabaseDate(changes.finished_at),
            };
      const updated = await connection('automation_run_steps')
        .update({
          ...statusChanges,
          updated_at: toDatabaseDate(changes.updated_at),
          locked_by: null,
          locked_at: null,
        })
        .where('id', step.id)
        .where('status', 'pending')
        .where('locked_by', step.locked_by);
      return updated > 0;
    },

    withConnection: (fn) => fn(knex),

    withTransaction: (fn) => knex.transaction(async (txn) => await fn(txn)),
  } satisfies AutomationsRepository2<Connection>;
};
