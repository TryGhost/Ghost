import type { AutomationTriggerRuleDefinition } from './trigger-rules';
import errors from '@tryghost/errors';
import ObjectId from 'bson-objectid';
import { type Knex } from 'knex';
// @ts-expect-error This module currently lacks type definitions.
import lexicalLib from '../../lib/lexical';
import urlUtils from '../../../shared/url-utils';
import { DEFAULT_EMAIL_DESIGN_SETTING_SLUG } from '../member-welcome-emails/constants';
import { buildAutomation } from './automation-detail';
import { replaceAutomationGraph } from './automation-graph';
import type { Automation, AutomationsRepository } from './automations-repository';
import type { AutomationRow, AutomationsRepository2 } from './automations-repository-2';
import type { EditAutomationData } from './automations-schemas';
import { toDatabaseDate } from '#support/database';
import { getStaleLockCutoff } from './stale-lock-cutoff';
import { getLimitService } from '../../../legacy-registry/limits';
import { createDatabaseAutomationsRepository2 } from './database-automations-repository-2';

const formatEmailLexical = (lexical: string): string =>
  urlUtils.lexicalToTransformReady(lexical, {
    nodes: lexicalLib.nodes,
    transformMap: lexicalLib.urlTransformMap,
  });
const graphDependencies = {
  defaultEmailDesignSlug: DEFAULT_EMAIL_DESIGN_SETTING_SLUG,
  formatEmailLexical,
};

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

        await replaceAutomationGraph(repository2, graphDependencies, trx, automation.id, data);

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
          await replaceAutomationGraph(repository2, graphDependencies, trx, updatedAutomation.id, {
            actions: data.actions,
            edges: data.edges,
          });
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
