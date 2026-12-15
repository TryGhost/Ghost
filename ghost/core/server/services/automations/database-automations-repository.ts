import type { AutomationTriggerRuleDefinition } from './trigger-rules';
import errors from '@tryghost/errors';
import tpl from '@tryghost/tpl';
import { isDeepStrictEqual } from 'node:util';
import ObjectId from 'bson-objectid';
import { type Knex } from 'knex';
// @ts-expect-error This module currently lacks type definitions.
import lexicalLib from '../../lib/lexical';
import urlUtils from '../../../shared/url-utils';
import { DEFAULT_EMAIL_DESIGN_SETTING_SLUG } from '../member-welcome-emails/constants';
import type {
  Automation,
  AutomationAction,
  AutomationEdge,
  AutomationsRepository,
} from './automations-repository';
import type {
  ActionRevisionToInsert,
  ActionToInsert,
  AutomationRow,
  AutomationsRepository2,
} from './automations-repository-2';
import { buildAutomation } from './automation-detail';
import type { EditAutomationData } from './automations-schemas';
import { fromDatabaseDate, toDatabaseDate, type DatabaseDate } from '#support/database';
import { getStaleLockCutoff } from './stale-lock-cutoff';
import { getLimitService } from '../../../legacy-registry/limits';
import type { ExclusifyUnion } from 'type-fest';
import { createDatabaseAutomationsRepository2 } from './database-automations-repository-2';

const messages = {
  conflictingAutomationActionId:
    'Automation action "{actionId}" already exists and cannot be inserted.',
  conflictingAutomationActionType:
    'Automation action "{actionId}" already exists with a different type.',
  defaultEmailDesignSettingNotFound: 'Default automated email design setting not found.',
};

type ActionRevisionRow = {
  action_id: string;
  created_at: DatabaseDate;
  wait_hours: number | null;
  email_subject: string | null;
  email_lexical: string | null;
  email_design_setting_id: string | null;
};

type WaitActionData = Extract<AutomationAction, { type: 'wait' }>['data'];
type SendEmailActionData = Extract<AutomationAction, { type: 'send_email' }>['data'];
type RevisionDataFor<ActionDataT> = {
  [FieldT in keyof ActionDataT]: ActionRevisionRow[FieldT & keyof ActionRevisionRow];
};
type WaitRevisionData = RevisionDataFor<WaitActionData>;
type SendEmailRevisionData = RevisionDataFor<SendEmailActionData>;

export function createDatabaseAutomationsRepository({
  knex,
}: {
  knex: Knex;
}): AutomationsRepository {
  // NOTE: We are transitioning to this new API. This will be removed soon. See NY-1704.
  const repository2 = createDatabaseAutomationsRepository2({
    knex,
  });

  return {
    async add(data) {
      return await knex.transaction(async (trx) => {
        await repository2.lockAutomationChanges(trx);
        switch (data.status) {
          case 'active':
            await getLimitService().errorIfWouldGoOverLimit('limitAutomations', {
              transacting: trx,
            });
            break;
          case 'inactive':
          case 'archived':
            break;
          default: {
            const _exhaustive: never = data.status;
            throw new errors.InternalServerError({
              message: `Unexpected automation status: ${_exhaustive}`,
            });
          }
        }
        const tierIds = [
          ...new Set(
            data.trigger_rules.flatMap((rule) => (rule.product_id ? [rule.product_id] : [])),
          ),
        ];
        if (tierIds.length > 0) {
          // Lock the products so they aren't archived or deleted while we're adding.
          const tiers = await trx('products')
            .select('id')
            .whereIn('id', tierIds)
            .where({ type: 'paid', active: true })
            .orderBy('id')
            .forUpdate();
          if (tiers.length !== tierIds.length) {
            throw new errors.ValidationError({
              message: 'Trigger tiers must all be active paid tiers.',
              property: 'trigger_rules',
            });
          }
        }

        await validateTriggerReferences(trx, data.trigger_rules);

        const now = new Date();
        const automation: AutomationRow = {
          id: ObjectId().toHexString(),
          slug: null,
          name: data.name,
          description: data.description,
          status: data.status,
          created_at: toDatabaseDate(now),
          updated_at: toDatabaseDate(now),
        };

        await trx('automations').insert(automation);

        const rules = data.trigger_rules.map((rule) => ({
          ...rule,
          id: ObjectId().toHexString(),
          automation_id: automation.id,
          created_at: now,
        }));
        await repository2.insertTriggerRules(trx, rules);

        await replaceAutomationGraph(repository2, trx, automation.id, data.actions, data.edges);

        return await buildAutomation(repository2, urlUtils, trx, automation);
      });
    },

    async edit(id: string, data: EditAutomationData): Promise<Automation | null> {
      return await knex.transaction(async (trx) => {
        await repository2.lockAutomationChanges(trx);

        const automation = await repository2.loadAutomation(trx, id);

        if (!automation) {
          return null;
        }

        if (data.status === 'active' && getLimitService().isLimited('limitAutomations')) {
          // Active legacy welcome emails start consuming a slot when they gain a graph.
          const addsFirstGraph =
            automation.status === 'active' &&
            (data.actions?.length ?? 0) > 0 &&
            !(await trx('automation_actions')
              .select('id')
              .where('automation_id', id)
              .whereNull('deleted_at')
              .first());
          if (automation.status !== 'active' || addsFirstGraph) {
            await getLimitService().errorIfWouldGoOverLimit('limitAutomations', {
              transacting: trx,
            });
          }
        }

        const now = new Date();

        const triggerRules = data.trigger_rules ?? [];
        const tierIds = [
          ...new Set(triggerRules.flatMap((rule) => (rule.product_id ? [rule.product_id] : []))),
        ];
        if (tierIds.length > 0) {
          // Lock the products so they aren't deleted while we're editing.
          const tiers = await trx('products')
            .select('id')
            .whereIn('id', tierIds)
            .where('type', 'paid')
            .orderBy('id')
            .forUpdate();
          if (tiers.length !== new Set(tierIds).size) {
            throw new errors.ValidationError({
              message: 'Trigger tiers must all be paid tiers.',
              property: 'trigger_rules',
            });
          }
        }

        // A full activation can omit trigger_rules, so validate the saved
        // rules as well. A deleted trigger must never become live again.
        const rulesToValidate =
          data.status === 'active' && data.trigger_rules === undefined
            ? await repository2.loadTriggerRuleDefinitions(trx, id)
            : triggerRules;
        await validateTriggerReferences(trx, rulesToValidate);

        const updatedAutomation = await updateAutomation(repository2, trx, {
          ...automation,
          name: data.name ?? automation.name,
          description: data.description ?? automation.description,
          status: data.status,
          updated_at: toDatabaseDate(now),
        });

        if (data.trigger_rules !== undefined) {
          await repository2.deleteTriggerRules(trx, id);
          const rules = triggerRules.map((rule) => ({
            ...rule,
            id: ObjectId().toHexString(),
            automation_id: id,
            created_at: now,
          }));
          await repository2.insertTriggerRules(trx, rules);
        }

        if (data.actions !== undefined) {
          await replaceAutomationGraph(
            repository2,
            trx,
            updatedAutomation.id,
            data.actions,
            data.edges,
          );
        }

        switch (updatedAutomation.status) {
          case 'active':
            break;
          case 'inactive':
          case 'archived':
            await cancelCancelablePendingStepsForAutomation(trx, updatedAutomation.id, now);
            break;
          default: {
            const _exhaustive: never = updatedAutomation.status;
            throw new errors.InternalServerError({
              message: `Unexpected automation status: ${_exhaustive}`,
            });
          }
        }

        return await buildAutomation(repository2, urlUtils, trx, updatedAutomation);
      });
    },
  };
}

async function cancelCancelablePendingStepsForAutomation(
  trx: Knex.Transaction,
  automationId: string,
  now: Readonly<Date>,
): Promise<void> {
  const nowString = toDatabaseDate(now);
  const staleLockCutoff = toDatabaseDate(getStaleLockCutoff(now));
  await trx('automation_run_steps')
    .update({
      status: 'automation disabled',
      finished_at: nowString,
      updated_at: nowString,
      locked_by: null,
      locked_at: null,
    })
    .where('status', 'pending')
    .whereIn(
      'automation_run_id',
      trx('automation_runs').select('id').where('automation_id', automationId),
    )
    .where((builder) => {
      builder.whereNull('locked_by').orWhere('locked_at', '<', staleLockCutoff);
    });
}

async function updateAutomation(
  repository: AutomationsRepository2<Knex | Knex.Transaction>,
  trx: Knex.Transaction,
  automation: AutomationRow,
): Promise<AutomationRow> {
  await trx('automations')
    .update({
      name: automation.name,
      description: automation.description,
      status: automation.status,
      updated_at: automation.updated_at,
    })
    .where('id', automation.id);

  return requireAutomation(await repository.loadAutomation(trx, automation.id), automation.id);
}

async function replaceAutomationGraph(
  repository2: AutomationsRepository2<Knex | Knex.Transaction>,
  trx: Knex.Transaction,
  automationId: string,
  submittedActions: AutomationAction[],
  edges: AutomationEdge[],
): Promise<void> {
  const existingActions = await loadAutomationActionRows(trx, automationId);
  const existingActionById = new Map(existingActions.map((action) => [action.id, action]));
  const actions = (await resolveEmailDesignSettingIds(trx, submittedActions)).map(
    formatActionOnWrite,
  );
  const submittedActionIds = new Set(actions.map((action) => action.id));
  const actionIdsWithOwners = await loadActionIdsWithOwners(trx, [...submittedActionIds]);
  const latestRevisionByActionId = new Map(
    (await loadLatestActionRevisions(trx, [...submittedActionIds])).map((revision) => [
      revision.action_id,
      revision,
    ]),
  );
  const nowDate = new Date();
  const now = toDatabaseDate(nowDate);
  const actionsToInsert: ActionToInsert[] = [];
  const revisionsToInsert: ActionRevisionToInsert[] = [];

  for (const action of actions) {
    const existingAction = existingActionById.get(action.id);
    if (existingAction) {
      if (existingAction.type !== action.type) {
        throw new errors.ValidationError({
          message: tpl(messages.conflictingAutomationActionType, {
            actionId: action.id,
          }),
          property: 'actions.type',
        });
      }
    } else {
      if (actionIdsWithOwners.has(action.id)) {
        throw new errors.ValidationError({
          message: tpl(messages.conflictingAutomationActionId, {
            actionId: action.id,
          }),
          property: 'actions.id',
        });
      }

      actionsToInsert.push({
        id: action.id,
        created_at: nowDate,
        updated_at: nowDate,
        automation_id: automationId,
        type: action.type,
      });
    }

    const latestRevision = latestRevisionByActionId.get(action.id);
    if (shouldInsertActionRevision(action, latestRevision)) {
      revisionsToInsert.push(
        buildActionRevision(
          action,
          getNextRevisionCreatedAt(latestRevision?.created_at ?? null, now),
        ),
      );
    }
  }

  await repository2.insertActions(trx, actionsToInsert);
  await repository2.insertActionRevisions(trx, revisionsToInsert);

  const actionIdsToSoftDelete = existingActions
    .filter((existingAction) => !submittedActionIds.has(existingAction.id))
    .map((existingAction) => existingAction.id);
  await softDeleteActions(trx, actionIdsToSoftDelete, now);

  await deleteAutomationEdges(trx, automationId);

  await insertActionEdges(trx, edges);
}

function formatActionOnWrite(action: AutomationAction): AutomationAction {
  if (action.type !== 'send_email') {
    return action;
  }

  return {
    ...action,
    data: {
      ...action.data,
      email_lexical: urlUtils.lexicalToTransformReady(action.data.email_lexical, {
        nodes: lexicalLib.nodes,
        transformMap: lexicalLib.urlTransformMap,
      }),
    },
  };
}

async function resolveEmailDesignSettingIds(
  trx: Knex.Transaction,
  actions: ReadonlyArray<AutomationAction>,
): Promise<AutomationAction[]> {
  if (
    !actions.some(
      (action) =>
        action.type === 'send_email' &&
        action.data.email_design_setting_id === DEFAULT_EMAIL_DESIGN_SETTING_SLUG,
    )
  ) {
    return [...actions];
  }

  const defaultEmailDesignSettingId = await loadDefaultEmailDesignSettingId(trx);

  return actions.map((action) => {
    if (
      action.type !== 'send_email' ||
      action.data.email_design_setting_id !== DEFAULT_EMAIL_DESIGN_SETTING_SLUG
    ) {
      return action;
    }

    return {
      ...action,
      data: {
        ...action.data,
        email_design_setting_id: defaultEmailDesignSettingId,
      },
    };
  });
}

async function loadDefaultEmailDesignSettingId(trx: Knex.Transaction): Promise<string> {
  const row = await trx('email_design_settings')
    .select('id')
    .where('slug', DEFAULT_EMAIL_DESIGN_SETTING_SLUG)
    .first();

  if (!row?.id) {
    throw new errors.InternalServerError({
      message: tpl(messages.defaultEmailDesignSettingNotFound),
    });
  }

  return row.id;
}

async function loadAutomationActionRows(
  trx: Knex.Transaction,
  automationId: string,
): Promise<Array<Pick<AutomationAction, 'id' | 'type'>>> {
  return await trx('automation_actions')
    .select('id', 'type')
    .where('automation_id', automationId)
    .whereNull('deleted_at');
}

async function loadActionIdsWithOwners(
  trx: Knex.Transaction,
  actionIds: ReadonlyArray<string>,
): Promise<Set<string>> {
  if (actionIds.length === 0) {
    return new Set();
  }
  const rows = await trx('automation_actions').select('id').whereIn('id', actionIds);
  return new Set(rows.map((row) => row.id));
}

function shouldInsertActionRevision(
  action: AutomationAction,
  latestRevision: ActionRevisionRow | undefined,
): boolean {
  if (!latestRevision) {
    return true;
  }

  return !isDeepStrictEqual(buildRevisionActionData(action, latestRevision), action.data);
}

function buildRevisionActionData(
  action: AutomationAction,
  revision: ActionRevisionRow,
): ExclusifyUnion<WaitRevisionData | SendEmailRevisionData> {
  switch (action.type) {
    case 'wait':
      return {
        wait_hours: revision.wait_hours,
      };
    case 'send_email':
      return {
        email_subject: revision.email_subject,
        email_lexical: revision.email_lexical,
        email_design_setting_id: revision.email_design_setting_id,
      };
    /* v8 ignore start -- @preserve */
    default: {
      const _exhaustive: never = action;
      throw new errors.InternalServerError({
        message: `Unhandled action type: ${_exhaustive}`,
      });
    }
    /* v8 ignore stop -- @preserve */
  }
}

async function loadLatestActionRevisions(
  trx: Knex.Transaction,
  actionIds: ReadonlyArray<string>,
): Promise<ActionRevisionRow[]> {
  if (actionIds.length === 0) {
    return [];
  }

  const latestRevisionDates = trx('automation_action_revisions')
    .select('action_id')
    .max({ created_at: 'created_at' })
    .whereIn('action_id', actionIds)
    .groupBy('action_id')
    .as('latest_revision_dates');

  return await trx('automation_action_revisions')
    .select(
      'automation_action_revisions.action_id',
      'automation_action_revisions.created_at',
      'automation_action_revisions.wait_hours',
      'automation_action_revisions.email_subject',
      'automation_action_revisions.email_lexical',
      'automation_action_revisions.email_design_setting_id',
    )
    .innerJoin(latestRevisionDates, function () {
      this.on('automation_action_revisions.action_id', 'latest_revision_dates.action_id').andOn(
        'automation_action_revisions.created_at',
        'latest_revision_dates.created_at',
      );
    });
}

async function softDeleteActions(
  trx: Knex.Transaction,
  actionIds: ReadonlyArray<string>,
  deletedAt: string,
): Promise<void> {
  if (actionIds.length === 0) {
    return;
  }
  await trx('automation_actions')
    .update({
      deleted_at: deletedAt,
      updated_at: deletedAt,
    })
    .whereIn('id', actionIds);
}

function getNextRevisionCreatedAt(
  latestCreatedAt: DatabaseDate | null,
  requestedCreatedAt: string,
) {
  if (!latestCreatedAt) {
    return toDatabaseDate(requestedCreatedAt);
  }

  const requestedTime = fromDatabaseDate(requestedCreatedAt).getTime();
  const latestTime = fromDatabaseDate(latestCreatedAt).getTime();

  if (requestedTime > latestTime) {
    return toDatabaseDate(requestedCreatedAt);
  }

  return toDatabaseDate(new Date(latestTime + 1000));
}

function buildActionRevision(action: AutomationAction, createdAt: string): ActionRevisionToInsert {
  switch (action.type) {
    case 'wait':
      return {
        id: ObjectId().toString(),
        created_at: createdAt,
        action_id: action.id,
        wait_hours: action.data.wait_hours,
        email_subject: null,
        email_lexical: null,
        email_design_setting_id: null,
      };
    case 'send_email':
      return {
        id: ObjectId().toString(),
        created_at: createdAt,
        action_id: action.id,
        wait_hours: null,
        email_subject: action.data.email_subject,
        email_lexical: action.data.email_lexical,
        email_design_setting_id: action.data.email_design_setting_id,
      };
    /* v8 ignore start -- @preserve */
    default: {
      const _exhaustive: never = action;
      throw new errors.InternalServerError({
        message: `Unexpected action type ${_exhaustive}`,
      });
    }
    /* v8 ignore stop -- @preserve */
  }
}

async function deleteAutomationEdges(trx: Knex.Transaction, automationId: string): Promise<void> {
  await trx('automation_action_edges')
    .delete()
    .whereIn(
      'source_action_id',
      trx('automation_actions').select('id').where('automation_id', automationId),
    );
}

async function insertActionEdges(
  trx: Knex.Transaction,
  edges: ReadonlyArray<AutomationEdge>,
): Promise<void> {
  if (edges.length === 0) {
    return;
  }
  await trx('automation_action_edges').insert(
    edges.map((edge) => ({
      source_action_id: edge.source_action_id,
      target_action_id: edge.target_action_id,
    })),
  );
}

function requireAutomation(automation: AutomationRow | null, id: string): AutomationRow {
  if (!automation) {
    throw new errors.InternalServerError({
      message: `Updated automation "${id}" could not be loaded.`,
    });
  }

  return automation;
}

async function validateTriggerReferences(
  trx: Knex.Transaction,
  rules: readonly AutomationTriggerRuleDefinition[],
): Promise<void> {
  for (const rule of rules) {
    switch (rule.trigger_type) {
      case 'free_signup':
      case 'paid_subscription_started':
      case 'paid_subscription_changed':
        break;
      case 'label_added': {
        const label = await trx('labels')
          .select('id')
          .where('id', rule.label_id)
          .forUpdate()
          .first();
        if (!label) {
          throw new errors.ValidationError({
            message: 'Trigger label must exist.',
            property: 'trigger_rules',
          });
        }
        break;
      }
      default: {
        const _exhaustive: never = rule;
        throw new errors.InternalServerError({
          message: `Unexpected automation trigger rule: ${_exhaustive}`,
        });
      }
    }
  }
}
