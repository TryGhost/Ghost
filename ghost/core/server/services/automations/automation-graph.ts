import { isDeepStrictEqual } from 'node:util';
import errors from '@tryghost/errors';
import ObjectId from 'bson-objectid';
import { fromDatabaseDate, toDatabaseDate } from '#support/database';
import type {
  ActionRevisionToInsert,
  ActionToInsert,
  AutomationsRepository2,
  LatestActionRevisionRow,
} from './automations-repository-2';
import type { AddAutomationData } from './automations-schemas';

type Graph = Pick<AddAutomationData, 'actions' | 'edges'>;
type Action = Graph['actions'][number];

export async function replaceAutomationGraph<Connection>(
  repository: AutomationsRepository2<Connection>,
  {
    defaultEmailDesignSlug,
    formatEmailLexical,
  }: { defaultEmailDesignSlug: string; formatEmailLexical: (lexical: string) => string },
  trx: Connection,
  automationId: string,
  { actions: submittedActions, edges }: Graph,
): Promise<void> {
  const existingActions = await repository.loadUndeletedActions(trx, automationId);
  const existingActionById = new Map(existingActions.map((action) => [action.id, action]));
  const usesDefaultEmailDesign = (action: Action) =>
    action.type === 'send_email' && action.data.email_design_setting_id === defaultEmailDesignSlug;

  let defaultDesignId: string | null = null;
  if (submittedActions.some(usesDefaultEmailDesign)) {
    defaultDesignId = await repository.findEmailDesignSettingIdBySlug(trx, defaultEmailDesignSlug);
    if (!defaultDesignId) {
      throw new errors.InternalServerError({
        message: 'Default automated email design setting not found.',
      });
    }
  }

  const actions = submittedActions.map((action) => {
    if (action.type === 'wait') {
      return action;
    }
    return {
      ...action,
      data: {
        ...action.data,
        email_design_setting_id:
          defaultDesignId !== null && usesDefaultEmailDesign(action)
            ? defaultDesignId
            : action.data.email_design_setting_id,
        email_lexical: formatEmailLexical(action.data.email_lexical),
      },
    };
  });
  const submittedActionIds = new Set(actions.map((action) => action.id));
  const actionIds = [...submittedActionIds];
  const existingIds = new Set(await repository.loadExistingActionIds(trx, actionIds));
  const latestRevisionByActionId = new Map(
    (await repository.loadLatestActionRevisions(trx, actionIds)).map((revision) => [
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
          message: `Automation action "${action.id}" already exists with a different type.`,
          property: 'actions.type',
        });
      }
    } else {
      if (existingIds.has(action.id)) {
        throw new errors.ValidationError({
          message: `Automation action "${action.id}" already exists and cannot be inserted.`,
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
    if (!latestRevision || !isDeepStrictEqual(revisionData(action, latestRevision), action.data)) {
      const latestTime = latestRevision?.created_at.getTime();
      const createdAt =
        latestTime !== undefined && fromDatabaseDate(now).getTime() <= latestTime
          ? toDatabaseDate(new Date(latestTime + 1000))
          : now;
      revisionsToInsert.push({
        id: ObjectId().toHexString(),
        action_id: action.id,
        created_at: createdAt,
        wait_hours: action.type === 'wait' ? action.data.wait_hours : null,
        email_subject: action.type === 'send_email' ? action.data.email_subject : null,
        email_lexical: action.type === 'send_email' ? action.data.email_lexical : null,
        email_design_setting_id:
          action.type === 'send_email' ? action.data.email_design_setting_id : null,
      });
    }
  }

  await repository.insertActions(trx, actionsToInsert);
  await repository.insertActionRevisions(trx, revisionsToInsert);

  const omittedActionIds = existingActions
    .filter((action) => !submittedActionIds.has(action.id))
    .map((action) => action.id);
  await repository.softDeleteActions(trx, omittedActionIds, nowDate);
  await repository.deleteAutomationEdges(trx, automationId);
  await repository.insertActionEdges(trx, edges);
}

function revisionData(action: Action, revision: LatestActionRevisionRow) {
  return action.type === 'wait'
    ? { wait_hours: revision.wait_hours }
    : {
        email_subject: revision.email_subject,
        email_lexical: revision.email_lexical,
        email_design_setting_id: revision.email_design_setting_id,
      };
}
