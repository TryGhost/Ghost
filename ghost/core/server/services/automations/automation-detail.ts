import errors from '@tryghost/errors';
import type UrlUtils from '@tryghost/url-utils';
import { fromDatabaseDate, type DatabaseDate } from '#support/database';
import type { Automation, AutomationSummary } from './automations-repository';
import type { AutomationRow, AutomationsRepository2 } from './automations-repository-2';

const EMPTY_EMAIL_COUNTS = {
  email_clicked_count: 0,
  email_sent_count: 0,
  email_opened_count: 0,
};

function serializeDate(date: DatabaseDate) {
  const normalizedDate = fromDatabaseDate(date);
  normalizedDate.setMilliseconds(0);
  return normalizedDate.toISOString();
}

export function buildAutomationSummary(automation: AutomationRow): AutomationSummary {
  return {
    id: automation.id,
    slug: automation.slug,
    name: automation.name,
    description: automation.description,
    status: automation.status,
    created_at: serializeDate(automation.created_at),
    updated_at: serializeDate(automation.updated_at),
  };
}

export async function buildAutomation<Connection>(
  repository: AutomationsRepository2<Connection>,
  urlUtils: Pick<UrlUtils, 'transformReadyToAbsolute'>,
  trx: Connection,
  automation: AutomationRow,
): Promise<Automation> {
  const actions = await repository.loadCurrentActions(trx, automation.id);
  const countsByAction = await repository.loadActionEmailCounts(
    trx,
    actions.map((action) => action.id),
  );
  const edges = await repository.loadEdgeRows(trx, automation.id);
  const rules = await repository.loadTriggerRuleDefinitions(trx, automation.id);

  if (rules.length === 0) {
    throw new errors.InternalServerError({
      message: `No trigger rules for automation ${automation.id}`,
    });
  }

  return {
    ...buildAutomationSummary(automation),
    trigger_rules: rules,
    actions: actions.map((action) => {
      if (action.type === 'wait') {
        return { id: action.id, type: action.type, data: { wait_hours: action.wait_hours } };
      }

      const {
        email_clicked_count: clicked,
        email_sent_count: sent,
        email_opened_count: opened,
      } = countsByAction.get(action.id) ?? EMPTY_EMAIL_COUNTS;

      return {
        id: action.id,
        type: action.type,
        data: {
          email_subject: action.email_subject,
          email_lexical: urlUtils.transformReadyToAbsolute(action.email_lexical),
          email_design_setting_id: action.email_design_setting_id,
        },
        stats: {
          email_clicked_count: clicked,
          email_sent_count: sent,
          email_opened_count: opened,
          opened_rate: sent ? Math.round((opened / sent) * 100) : null,
          clicked_rate: sent ? Math.round((clicked / sent) * 100) : null,
        },
      };
    }),
    edges,
  };
}
