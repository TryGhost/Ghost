import DatabaseInfo from '@tryghost/database-info';
import errors from '@tryghost/errors';
import ObjectID from 'bson-objectid';
import type { Knex } from 'knex';
import { z } from 'zod';
import type { RequestContext } from '../../lib/actor';
import { isForeignKeyViolation, uniqueViolationColumn } from '../../lib/db-errors';
import { databaseNow, DbDateText, toDatabaseDate } from '../../lib/db-types/date';
import { DbJson } from '../../lib/db-types/json';
import { ensureTransaction } from '../../lib/ensure-transaction';
import { sortable } from '../../lib/sortable';
import { SegmentAdded, SegmentDeleted, SegmentEdited, type OnSegmentUpdated } from './changes';
import { copiedSegments, copySegments } from './email-copies';
import { definitionOf, filterNamesSegment, type SegmentSource } from './expansion';
import {
  FilterNamesSegmentError,
  FilterUnparseableError,
  NameTakenError,
  NoFreeSlugError,
  OrderOutOfDateError,
  type SegmentError,
  SegmentInUseError,
  SegmentNotFoundError,
  SlugChangedError,
  SlugTakenError,
  SlugUnusableError,
} from './errors';
import {
  isParseableFilter,
  readsBackInFilter,
  Segment,
  SEGMENT_HISTORY_EVENTS,
  type SegmentFilter,
  SegmentHistoryEntry,
  SegmentId,
  type SegmentInclusion,
  type SegmentName,
  type SegmentSlug,
  type SegmentWithHistory,
} from './models';
import { isHeld } from './pending-sends';
import { slugsForName } from './slugs';
import type { SegmentChangeAttempt, SegmentsTracking } from './tracking';

/** A segment a command adds. */
export interface NewSegment {
  name: SegmentName;
  filter: SegmentFilter;
  /**
   * The slug to give the segment. It has to be one a filter can name and that no other segment
   * has. Without one, the slug is minted from the name.
   */
  slug?: SegmentSlug;
}

/**
 * A change to a segment's name, its filter, or both. What a change leaves out stays as it is
 * stored, so a change that gives only the filter can't undo a rename made since the caller read
 * the segment. A change can give the segment's own slug back, so that a segment as the API
 * returns it is a valid change. Any other slug is rejected: a segment's slug doesn't change.
 */
export interface SegmentEdit {
  name?: SegmentName;
  filter?: SegmentFilter;
  slug?: SegmentSlug;
}

/** Which segments a browse returns: those with any of `slugs`, or every segment without it. */
export interface SegmentCriteria {
  slugs?: readonly SegmentSlug[];
}

/**
 * A members filter, compiled as the members list compiles it. Each call of `query()` returns a
 * new query of the members it selects, with no columns selected, which runs in the transaction
 * the filter was resolved in, or on the default connection when there was none.
 */
export interface MembersFilter {
  query(): Knex.QueryBuilder;
}

/**
 * Resolves a members filter's text, in `executor` when that is a transaction. A query builder
 * can't be what a promise resolves to, because awaiting one runs it.
 */
export type ResolveMembersFilter = (filter: string, executor: Knex) => Promise<MembersFilter>;

/**
 * A segment as a read of its members read it, and the ids of every member its filter selected,
 * from one statement that selects only the members' ids, in whatever order the database returned
 * them.
 */
export interface SegmentMembers {
  segment: Segment;
  memberIds: readonly string[];
}

interface SegmentsServiceDeps {
  knex: Knex;
  tracking: Pick<SegmentsTracking, 'change'>;
  /** Called with each change a command makes, inside the command's transaction. */
  onSegmentUpdated: OnSegmentUpdated;
  resolveMembersFilter: ResolveMembersFilter;
}

const TABLE = 'segments';

/** The columns a segment is read from: one for each of its fields. */
const COLUMNS = Segment.keyof().options;

const StoredSegment = Segment.optional();

/**
 * Newest first. Times go down to the second, so ties are broken by id: ObjectIds increase over
 * time, so a higher id is newer.
 */
const newestFirst = (a: SegmentHistoryEntry, b: SegmentHistoryEntry) =>
  b.created_at.getTime() - a.created_at.getTime() || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);

/**
 * A segment's history, as a read includes it: one column of JSON holding each action History
 * holds for the segment that a history lists, with the name of the staff user who made it.
 */
const history = {
  select(query: Knex.QueryBuilder, db: Knex) {
    const entry = `JSON_OBJECT('id', actions.id, 'event', actions.event, 'actor', JSON_OBJECT('id', actions.actor_id, 'name', users.name), 'created_at', actions.created_at)`;
    // MySQL's driver hands over a JSON result already parsed, so it is cast to the text that
    // SQLite hands over. MySQL gives NULL for a segment with no entries, and SQLite `[]`.
    const entries = DatabaseInfo.isMySQL(db)
      ? `CAST(JSON_ARRAYAGG(${entry}) AS CHAR)`
      : `JSON_GROUP_ARRAY(${entry})`;
    query.select(
      db('actions')
        // Left join, so actions by deleted users still show, just without a name.
        .leftJoin('users', 'users.id', 'actions.actor_id')
        .where('actions.resource_type', 'segment')
        .whereIn('actions.event', SEGMENT_HISTORY_EVENTS)
        .where('actions.resource_id', db.ref(`${TABLE}.id`))
        .select(db.raw(entries))
        .as('history'),
    );
  },
  /**
   * The column as the segment's history, newest first, which the schema sorts because MySQL can't
   * order the entries of an aggregate.
   */
  field: DbJson(z.array(SegmentHistoryEntry.extend({ created_at: DbDateText })), {
    message: "A segment's history is not JSON.",
  })
    .nullable()
    .transform((entries) => (entries ?? []).sort(newestFirst)),
};

/**
 * What a read of a segment can include, by the name a request gives. Each adds itself to the
 * read's query, so the read stays one query whatever it includes.
 */
const INCLUSIONS = { history } satisfies Record<
  SegmentInclusion,
  { select(query: Knex.QueryBuilder, db: Knex): void }
>;

/** Segments as a query returns them, each with its history when the query selected it. */
const StoredSegments = z.array(Segment.extend({ history: history.field.optional() }));

/** Members' ids, as the reads of a segment's members pluck them. */
const MemberIds = z.array(z.string());

/** A new segment's id. */
const newId = () => SegmentId.parse(new ObjectID().toHexString());

/** Rejects a change because no segment has the id in the request. */
function notFound(attempt: SegmentChangeAttempt): never {
  attempt.rejecting('not_found');
  throw new SegmentNotFoundError();
}

/** Rejects a change with `error`, after recording on the change's span why it was rejected. */
function reject(attempt: SegmentChangeAttempt, error: SegmentError): never {
  attempt.rejecting(error.reason);
  throw error;
}

/** Which value that must be unique another segment has, when the table rejects a new row. */
type Clash = 'name' | 'slug';

/**
 * Segments: named filters over members, which Admin shows as saved member views. They are rows
 * of the segments table, in the order of the table's sortable collection.
 *
 * The table's unique indexes decide whether another segment has a name or a slug a caller gives,
 * and a write they reject is rejected as taken. They compare by the database's collation: MySQL's
 * ignores case and accents, so it counts "VIP" and "vip", and "Cafe" and "Café", as one name.
 * SQLite, until it is no longer supported, compares bytes. A minted slug is one no stored segment
 * has, and the index still rejects one another request takes at the same time.
 *
 * Each segment has a readable slug, which a members filter names it by and which doesn't change
 * when the segment is renamed. A caller
 * that adds a segment can give its slug, which has to be one a filter can name and that no other
 * segment has; otherwise the slug is minted from the name. Two segments can't have one slug, and
 * a deleted segment's slug can be given to a segment added later.
 *
 * Every method reads or writes through the executor it's given. Given a transaction, a command
 * joins it; given a plain connection, it opens its own. Each command but a reorder, which History
 * doesn't record, reports the change it made through `onSegmentUpdated` as its last step inside
 * the transaction, so a failure there fails the command. A command that opened its own transaction rolls the change back. A command that
 * joined a transaction leaves the rollback to the caller, who must not commit after a failure.
 * A change that is rejected has written nothing, so a caller's transaction can go on after it.
 *
 * Each command records a span through `tracking`, with whether it succeeded, was rejected or
 * failed.
 */
export class SegmentsService {
  private readonly knex: Knex;
  private readonly tracking: Pick<SegmentsTracking, 'change'>;
  private readonly onSegmentUpdated: OnSegmentUpdated;
  private readonly resolveMembersFilter: ResolveMembersFilter;
  private readonly rows = sortable(TABLE);

  constructor({ knex, tracking, onSegmentUpdated, resolveMembersFilter }: SegmentsServiceDeps) {
    this.knex = knex;
    this.tracking = tracking;
    this.onSegmentUpdated = onSegmentUpdated;
    this.resolveMembersFilter = resolveMembersFilter;
  }

  /** The segments `criteria` selects, in order: every segment without any criteria. */
  async browse(criteria: SegmentCriteria = {}, executor: Knex = this.knex): Promise<Segment[]> {
    const query = this.rows.inOrder(executor, {});
    if (criteria.slugs !== undefined) {
      if (criteria.slugs.length === 0) {
        return [];
      }
      query.whereIn(`${TABLE}.slug`, criteria.slugs);
    }
    return StoredSegments.parse(await query.select(...COLUMNS));
  }

  /**
   * The segment with `id`, read in one query with what `include` names joined to it. Fails with a
   * SegmentNotFoundError when there's no such segment.
   */
  async read(
    id: string,
    { include = [] }: { include?: readonly SegmentInclusion[] } = {},
    executor: Knex = this.knex,
  ): Promise<SegmentWithHistory> {
    const query = executor(TABLE)
      .where(`${TABLE}.id`, id)
      .select(COLUMNS.map((column) => `${TABLE}.${column}`));
    for (const name of include) {
      INCLUSIONS[name].select(query, executor);
    }
    const [segment] = StoredSegments.parse(await query);
    if (!segment) {
      throw new SegmentNotFoundError();
    }
    return segment;
  }

  /**
   * The segment with `id` and the ids of every member its filter selects now, which are the
   * members the members list shows for `segment:<slug>`. The ids are read whole, by one statement
   * after the segment's, so they are the members the returned segment's filter selects. Fails
   * with a SegmentNotFoundError when there's no such segment, and with a SegmentFilterInvalidError
   * when its stored filter can't be read as a members filter.
   */
  async members(id: SegmentId, executor: Knex = this.knex): Promise<SegmentMembers> {
    const { segment, members } = await this.membersOf(id, executor);
    const memberIds = MemberIds.parse(await members.query().pluck('members.id'));
    return { segment, memberIds };
  }

  /**
   * Which of `memberIds` the filter of the segment with `id` selects now, read in one statement.
   * An id no member has isn't selected. Fails as `members` does.
   */
  async membersAmong(
    id: SegmentId,
    memberIds: readonly string[],
    executor: Knex = this.knex,
  ): Promise<Set<string>> {
    const { members } = await this.membersOf(id, executor);
    const query = members.query().whereIn('members.id', memberIds);
    return new Set(MemberIds.parse(await query.pluck('members.id')));
  }

  /**
   * Whether the filter of the segment with `id` selects the member with `memberId` now. False
   * for an id no member has. Fails as `members` does.
   */
  async hasMember(id: SegmentId, memberId: string, executor: Knex = this.knex): Promise<boolean> {
    return (await this.membersAmong(id, [memberId], executor)).has(memberId);
  }

  copyForEmail(emailId: string, recipientFilter: string, trx: Knex.Transaction): Promise<void> {
    return copySegments(trx, emailId, recipientFilter, (slugs) => this.browse({ slugs }, trx));
  }

  copiesOfEmail(emailId: string, executor: Knex = this.knex): SegmentSource {
    return copiedSegments(executor, emailId);
  }

  /**
   * Adds a segment after the others, and returns it, created now and not yet edited. Its slug is
   * the one `input` gives, or else the first slug minted from its name that no other segment has.
   * Fails with a ValidationError when another segment has the name, when its filter isn't valid
   * NQL or names a segment, or when `input` gives a slug that a filter can't name or that another
   * segment has. Another segment can have the same filter.
   */
  add(context: RequestContext, input: NewSegment, executor: Knex = this.knex): Promise<Segment> {
    return this.tracking.change('add', (attempt) =>
      ensureTransaction(executor, async (trx) => {
        if (!isParseableFilter(input.filter)) {
          reject(attempt, new FilterUnparseableError());
        }
        // Expansion replaces a segment with its filter once, without recursing, so a segment's
        // filter can't name another segment
        if (filterNamesSegment(input.filter)) {
          reject(attempt, new FilterNamesSegmentError());
        }
        if (input.slug !== undefined && !readsBackInFilter(input.slug)) {
          reject(attempt, new SlugUnusableError());
        }
        // One time for both, so a new segment's `updated_at` is its `created_at`.
        const now = databaseNow();
        const segment = {
          id: newId(),
          name: input.name,
          filter: input.filter,
          created_at: now,
          updated_at: now,
        };
        const added =
          input.slug === undefined
            ? await this.insertMinted(trx, attempt, segment)
            : await this.insertGiven(trx, attempt, { ...segment, slug: input.slug });
        await this.onSegmentUpdated(trx, context, new SegmentAdded(added));
        return added;
      }),
    );
  }

  /**
   * Changes the name, the filter, or both, of the segment with `id`, and returns it, edited now.
   * Its slug and its place stay as they are. Fails with a NotFoundError when there's no such
   * segment, and with a ValidationError when another segment has the name, when `input` has a
   * filter other than the segment's own that isn't valid NQL or names a segment, or when `input`
   * has a slug other than the segment's own, because a segment's slug can't change. The segment's
   * own filter is accepted back as it is stored, even when it isn't valid NQL, as a stored filter
   * can be. A change that leaves the name and the filter as they are changes nothing, so nothing
   * is written or reported, and the segment keeps the time it was last edited.
   */
  edit(
    context: RequestContext,
    id: string,
    input: SegmentEdit,
    executor: Knex = this.knex,
  ): Promise<Segment> {
    return this.tracking.change('edit', (attempt) =>
      ensureTransaction(executor, async (trx) => {
        const previous = (await this.lock(id, trx)) ?? notFound(attempt);
        if (input.filter !== undefined && input.filter !== previous.filter) {
          if (!isParseableFilter(input.filter)) {
            reject(attempt, new FilterUnparseableError());
          }
          if (filterNamesSegment(input.filter)) {
            reject(attempt, new FilterNamesSegmentError());
          }
        }
        if (input.slug !== undefined && input.slug !== previous.slug) {
          reject(attempt, new SlugChangedError());
        }
        const name = input.name ?? previous.name;
        const filter = input.filter ?? previous.filter;
        if (name === previous.name && filter === previous.filter) {
          attempt.unchanged();
          return previous;
        }

        const segment = { ...previous, name, filter, updated_at: databaseNow() };
        try {
          await trx(TABLE)
            .where('id', previous.id)
            .update({ name, filter, updated_at: toDatabaseDate(segment.updated_at) });
        } catch (err) {
          if (uniqueViolationColumn(err, TABLE) === 'name') {
            reject(attempt, new NameTakenError());
          }
          throw err;
        }

        await this.onSegmentUpdated(trx, context, new SegmentEdited(previous, segment));
        return segment;
      }),
    );
  }

  /**
   * Puts the segments in the order of `ids`, and returns them in it. Fails with a ValidationError,
   * and changes nothing, unless `ids` names every segment exactly once.
   */
  reorder(ids: readonly string[], executor: Knex = this.knex): Promise<Segment[]> {
    return this.tracking.change('reorder', (attempt) =>
      ensureTransaction(executor, async (trx) => {
        // Nothing may read before the collection's reorder locks the segments: the first plain
        // read fixes what the transaction sees, and could then list a segment deleted since.
        try {
          await this.rows.reorder(trx, {}, ids);
        } catch (err) {
          // The collection's reorder fails with a ValidationError only for an incomplete order.
          if (err instanceof errors.ValidationError) {
            reject(attempt, new OrderOutOfDateError());
          }
          throw err;
        }
        return this.browse({}, trx);
      }),
    );
  }

  /**
   * Deletes the segment with `id`, and returns it. Fails with a NotFoundError when there's no
   * such segment, and with a ValidationError when a post's pending send names it.
   */
  destroy(context: RequestContext, id: string, executor: Knex = this.knex): Promise<Segment> {
    return this.tracking.change('delete', (attempt) =>
      ensureTransaction(executor, async (trx) => {
        const segment = (await this.lock(id, trx)) ?? notFound(attempt);
        if (await isHeld(trx, segment.id)) {
          reject(attempt, new SegmentInUseError());
        }
        try {
          await trx(TABLE).where('id', segment.id).del();
        } catch (err) {
          if (isForeignKeyViolation(err)) {
            reject(attempt, new SegmentInUseError());
          }
          throw err;
        }
        await this.onSegmentUpdated(trx, context, new SegmentDeleted(segment));
        return segment;
      }),
    );
  }

  /**
   * Inserts `segment` under the slug it was given. Rejects it when the table rejects the row
   * because another segment has the name or the slug: the caller asked for this slug, so no other
   * is tried.
   */
  private async insertGiven(
    trx: Knex.Transaction,
    attempt: SegmentChangeAttempt,
    segment: Segment,
  ): Promise<Segment> {
    const clash = await this.insert(trx, segment);
    if (clash === 'name') {
      reject(attempt, new NameTakenError());
    }
    if (clash === 'slug') {
      reject(attempt, new SlugTakenError());
    }
    return segment;
  }

  /**
   * Inserts `segment` under the first slug minted from its name that no stored segment has, and
   * returns it with that slug. The table rejects the row when another segment has the name, which
   * rejects the segment, or the slug, which one another request added at the same time can have:
   * a taken slug is skipped for the next one minted, so segments added at the same time whose
   * names mint the same slug are all added. Fails with a ValidationError when every slug minted
   * from the name is taken.
   */
  private async insertMinted(
    trx: Knex.Transaction,
    attempt: SegmentChangeAttempt,
    segment: Omit<Segment, 'slug'>,
  ): Promise<Segment> {
    // Read first, so that a name whose slugs are mostly taken isn't inserted once for each of them
    const taken = new Set((await this.browse({}, trx)).map(({ slug }) => slug));
    for (const slug of slugsForName(segment.name, taken)) {
      const added = { ...segment, slug };
      const clash = await this.insert(trx, added);
      if (clash === undefined) {
        return added;
      }
      if (clash === 'name') {
        reject(attempt, new NameTakenError());
      }
    }
    return reject(attempt, new NoFreeSlugError());
  }

  /**
   * Inserts `segment` after the others. Returns which value another segment has when the table's
   * unique index rejects the row, which the database's error names, and undefined when the row
   * is added. Any other rejection is thrown as it is.
   */
  private async insert(trx: Knex.Transaction, segment: Segment): Promise<Clash | undefined> {
    try {
      await this.rows.insert(
        trx,
        {},
        {
          ...segment,
          created_at: toDatabaseDate(segment.created_at),
          updated_at: toDatabaseDate(segment.updated_at),
        },
      );
      return undefined;
    } catch (err) {
      const column = uniqueViolationColumn(err, TABLE);
      if (column === 'name' || column === 'slug') {
        return column;
      }
      throw err;
    }
  }

  /**
   * The segment with `id`, and its filter resolved as a members filter. A stored filter the
   * members list would reject for this segment is rejected before it is resolved.
   */
  private async membersOf(
    id: SegmentId,
    executor: Knex,
  ): Promise<{ segment: Segment; members: MembersFilter }> {
    const segment = await this.read(id, {}, executor);
    definitionOf(segment);
    return { segment, members: await this.resolveMembersFilter(segment.filter, executor) };
  }

  /** The segment with `id`, if there is one, with its row locked until `trx` ends. */
  private async lock(id: string, trx: Knex.Transaction): Promise<Segment | undefined> {
    const row: unknown = await trx(TABLE)
      .where('id', id)
      .forUpdate()
      .first(...COLUMNS);
    return StoredSegment.parse(row);
  }
}
