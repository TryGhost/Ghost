import ObjectID from 'bson-objectid';
import type { Knex } from 'knex';
import type { RequestContext } from '../actor';
import { toDatabaseDate } from '#support/database';
import type { ActionKind, ActionVerb } from './kinds';

interface ActionOf<K extends ActionKind> {
  resourceType: K;
  event: ActionVerb<K>;
  /** What happened, in words, when the event alone doesn't say it, such as "reset". */
  actionName?: string;
  /** Anything else stored with the action, such as a field's key. */
  context?: ExtraContext;
}

/** The context keys the row's own fields and the acting app are stored under, which extra context can't replace. */
type ReservedKey = 'primary_name' | 'action_name' | 'count' | 'app_installation_id';

type ExtraContext = Record<string, unknown> & { [key in ReservedKey]?: never };

/**
 * A change to one resource. The name is stored with the action, so the history still reads
 * after the resource is deleted.
 */
interface SingleChange {
  resourceId: string;
  primaryName: string;
  count?: never;
}

/** A change to several resources at once, which belongs to none of them. */
interface BulkChange {
  resourceId: null;
  primaryName?: never;
  count?: number;
}

/**
 * An action to log. Only the kinds in `ACTION_KINDS` can be logged, and only with the verbs
 * each declares.
 */
export type ActionRow = {
  [K in ActionKind]: ActionOf<K> & (SingleChange | BulkChange);
}[ActionKind];

type ActionInsert = {
  resource_id: string | null;
  resource_type: string;
  actor_id: string;
  actor_type: string;
  event: string;
  context?: Record<string, unknown> | null;
};

/** Persists the row derived by a Bookshelf hook in the mutation's transaction. */
export function recordBookshelfAction(
  transacting: Knex.Transaction,
  row: ActionInsert,
  id: string,
): Promise<void> {
  return insertAction(transacting, row, id);
}

async function insertAction(
  transacting: Knex.Transaction,
  row: ActionInsert,
  id: string,
): Promise<void> {
  await transacting('actions').insert({
    id,
    resource_id: row.resource_id ?? null,
    resource_type: row.resource_type,
    actor_id: row.actor_id,
    actor_type: row.actor_type,
    event: row.event,
    context: row.context ? JSON.stringify(row.context) : null,
    created_at: toDatabaseDate(new Date()),
  });
}

/**
 * Logs staff actions to the `actions` table, which Admin's History page reads.
 *
 * An action is part of the change it records, so it's written in the command's transaction: it's
 * kept when the change is kept and never without it. A failed write fails the command, and its
 * change rolls back.
 */
export class ActionLog {
  /**
   * Logs an action by whoever `context` says is acting, in the command's transaction. Nothing is
   * logged when nobody is acting.
   */
  async record(
    transacting: Knex.Transaction,
    context: RequestContext,
    row: ActionRow,
  ): Promise<void> {
    const { actor } = context;
    if (!actor) {
      return;
    }
    await insertAction(
      transacting,
      {
        resource_id: row.resourceId,
        resource_type: row.resourceType,
        actor_id: actor.id,
        actor_type: actor.type,
        event: row.event,
        context: contextOf(row, context.appInstallationId),
      },
      // ObjectIds increase over time, which readers rely on to order actions within a second.
      new ObjectID().toHexString(),
    );
  }
}

// Only the fields that carry meaning are stored, as Bookshelf's action log does.
function contextOf(row: ActionRow, appInstallationId: string | undefined): ActionInsert['context'] {
  const context = {
    ...(row.primaryName === undefined ? {} : { primary_name: row.primaryName }),
    ...withoutReservedKeys(row.context),
    ...(row.actionName === undefined ? {} : { action_name: row.actionName }),
    ...(row.count === undefined ? {} : { count: row.count }),
    ...(appInstallationId === undefined ? {} : { app_installation_id: appInstallationId }),
  };
  return Object.keys(context).length ? context : null;
}

const RESERVED_KEYS: ReadonlySet<string> = new Set<ReservedKey>([
  'primary_name',
  'action_name',
  'count',
  'app_installation_id',
]);

// The type already rules these out; this keeps an untyped caller from replacing them too.
function withoutReservedKeys(context: ExtraContext = {}): Record<string, unknown> {
  return Object.fromEntries(Object.entries(context).filter(([key]) => !RESERVED_KEYS.has(key)));
}
