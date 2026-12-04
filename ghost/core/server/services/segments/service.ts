import DatabaseInfo from '@tryghost/database-info';
import errors from '@tryghost/errors';
import ObjectID from 'bson-objectid';
import type { Knex } from 'knex';
import { z } from 'zod';
import type { RequestContext } from '../../lib/actor';
import type { Condition } from '../../lib/filters';
import { isForeignKeyViolation, uniqueViolationColumn } from '../../lib/db-errors';
import { databaseNow, DbDate, DbDateText, toDatabaseDate } from '../../lib/db-types/date';
import { DbJson } from '../../lib/db-types/json';
import { ensureTransaction } from '../../lib/ensure-transaction';
import { sortable } from '../../lib/sortable';
import { SegmentAdded, SegmentDeleted, SegmentEdited, type OnSegmentUpdated } from './changes';
import {
  NameTakenError,
  NoFreeSlugError,
  OrderOutOfDateError,
  SegmentInUseError,
  SegmentNotFoundError,
  SlugChangedError,
  SlugTakenError,
  SlugUnusableError,
} from './errors';
import {
  decodeOrReject,
  readsBackInFilter,
  Segment,
  SEGMENT_HISTORY_EVENTS,
  SegmentData,
  SegmentHistoryEntry,
  SegmentId,
  type SegmentInclusion,
  type SegmentListInclusion,
  SegmentUsageAutomation,
  SegmentUsagePost,
  type SegmentSlug,
} from './models';
import { slugsForName } from './slugs';
import type { SegmentsTracking } from './tracking';

/** A segment a command adds. */
export const NewSegment = SegmentData.pick({ name: true, slug: true, filter: true }).partial({
  slug: true,
});
export type NewSegment = z.infer<typeof NewSegment>;

/**
 * A change to a segment's name, its filter, or both. What a change leaves out stays as it is
 * stored, so a change that gives only the filter can't undo a rename made since the caller read
 * the segment. A change can give the segment's own slug back, so that a segment as the API
 * returns it is a valid change. Any other slug is rejected: a segment's slug doesn't change.
 */
export const SegmentEdit = NewSegment.partial();
export type SegmentEdit = z.infer<typeof SegmentEdit>;

const NewSegmentRules = Segment.pick({ name: true, slug: true, filter: true }).partial({
  slug: true,
});

/** Which segments a browse returns: those with any of `slugs`, or every segment without it. */
export interface SegmentCriteria {
  slugs?: readonly SegmentSlug[];
  include?: readonly SegmentListInclusion[];
}

/**
 * A members filter, compiled as the members list compiles it. Each call of `query()` returns a
 * new query of the members it selects, with no columns selected, which runs in the transaction
 * the filter was resolved in, or on the default connection when there was none.
 */
export interface MembersFilter {
  query(): Knex.QueryBuilder;
}

export type ResolveMembersFilter = (filter: Condition, executor: Knex) => Promise<MembersFilter>;

/**
 * A segment as a read of its members read it, and the ids of every member its filter selected,
 * from one statement that selects only the members' ids, in whatever order the database returned
 * them.
 */
export interface SegmentMembers {
  segment: SegmentData;
  memberIds: readonly string[];
}

interface SegmentsServiceDeps {
  knex: Knex;
  tracking: Pick<SegmentsTracking, 'change'>;
  /** Called with each change a command makes, inside the command's transaction. */
  onSegmentUpdated: OnSegmentUpdated;
  resolveMembersFilter: ResolveMembersFilter;
  /**
   * Called first when a segment is deleted, inside the command's transaction, so that what refers
   * to the segment can let go of it or reject the deletion.
   */
  beforeSegmentDeleted: (trx: Knex.Transaction, id: string) => Promise<void>;
}

const TABLE = 'segments';

const DbSegment = SegmentData.omit({ history: true, usage: true }).extend({
  created_at: DbDate,
  updated_at: DbDate,
});

/** The columns a segment is read from: one for each of its fields. */
const COLUMNS = DbSegment.keyof().options;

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

const soonestFirst = (a: SegmentUsagePost, b: SegmentUsagePost) =>
  (a.published_at?.getTime() ?? Infinity) - (b.published_at?.getTime() ?? Infinity) ||
  (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

const byName = (a: SegmentUsageAutomation, b: SegmentUsageAutomation) =>
  a.name.localeCompare(b.name) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** A JSON array of `object` over the rows of a query, as text on both databases. */
const jsonArray = (db: Knex, object: string) =>
  DatabaseInfo.isMySQL(db)
    ? `CAST(JSON_ARRAYAGG(${object}) AS CHAR)`
    : `JSON_GROUP_ARRAY(${object})`;

/**
 * What stops a segment being deleted, as a read includes it: one column of JSON for the posts
 * bound to it, and one for the active automations it triggers, which are the ones a deletion is
 * rejected for.
 */
const usage = {
  select(query: Knex.QueryBuilder, db: Knex) {
    const post = `JSON_OBJECT('id', posts.id, 'title', posts.title, 'status', posts.status, 'published_at', posts.published_at)`;
    const automation = `JSON_OBJECT('id', automations.id, 'name', automations.name)`;
    query.select(
      db('posts_segments')
        .join('posts', 'posts.id', 'posts_segments.post_id')
        .where('posts_segments.segment_slug', db.ref(`${TABLE}.slug`))
        .select(db.raw(jsonArray(db, post)))
        .as('usage'),
      db('automations')
        .where('automations.status', 'active')
        .whereIn(
          'automations.id',
          db('automation_trigger_rules')
            .where('automation_trigger_rules.segment_id', db.ref(`${TABLE}.id`))
            .select('automation_trigger_rules.automation_id'),
        )
        .select(db.raw(jsonArray(db, automation)))
        .as('usage_automations'),
    );
  },
  posts: DbJson(z.array(SegmentUsagePost.extend({ published_at: DbDateText.nullable() })), {
    message: "A segment's usage is not JSON.",
  })
    .nullable()
    .transform((posts) => (posts ?? []).sort(soonestFirst)),
  automations: DbJson(z.array(SegmentUsageAutomation), {
    message: "A segment's usage is not JSON.",
  })
    .nullable()
    .transform((automations) => (automations ?? []).sort(byName)),
};

/**
 * What a read of a segment can include, by the name a request gives. Each adds itself to the
 * read's query, so the read stays one query whatever it includes.
 */
const INCLUSIONS = { history, usage } satisfies Record<
  SegmentInclusion,
  { select(query: Knex.QueryBuilder, db: Knex): void }
>;

/**
 * Segments as a query returns them, each with its history and its usage when the query selected
 * them.
 */
const DbSegments = z.array(
  DbSegment.extend({
    history: history.field.optional(),
    usage: usage.posts.optional(),
    usage_automations: usage.automations.optional(),
  }).transform(({ usage: posts, usage_automations: automations, ...segment }): SegmentData =>
    posts === undefined
      ? segment
      : { ...segment, usage: { posts, automations: automations ?? [] } },
  ),
);

/** Members' ids, as the reads of a segment's members pluck them. */
const MemberIds = z.array(z.string());

/** A new segment's id. */
const newId = () => SegmentId.parse(new ObjectID().toHexString());

/** Rejects a change because no segment has the id in the request. */
function notFound(): never {
  throw new SegmentNotFoundError();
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
  private readonly beforeSegmentDeleted: SegmentsServiceDeps['beforeSegmentDeleted'];
  private readonly rows = sortable(TABLE);

  constructor({
    knex,
    tracking,
    onSegmentUpdated,
    resolveMembersFilter,
    beforeSegmentDeleted,
  }: SegmentsServiceDeps) {
    this.knex = knex;
    this.tracking = tracking;
    this.onSegmentUpdated = onSegmentUpdated;
    this.resolveMembersFilter = resolveMembersFilter;
    this.beforeSegmentDeleted = beforeSegmentDeleted;
  }

  /** The segments `criteria` selects, in order: every segment without any criteria. */
  async browse(criteria: SegmentCriteria = {}, executor: Knex = this.knex): Promise<SegmentData[]> {
    const query = this.rows.inOrder(executor, {});
    if (criteria.slugs !== undefined) {
      if (criteria.slugs.length === 0) {
        return [];
      }
      query.whereIn(`${TABLE}.slug`, criteria.slugs);
    }
    const selected = query.select<z.input<typeof DbSegments>>(
      COLUMNS.map((column) => `${TABLE}.${column}`),
    );
    for (const name of criteria.include ?? []) {
      INCLUSIONS[name].select(selected, executor);
    }
    return z.decode(DbSegments, await selected);
  }

  /**
   * The segment with `id`, read in one query with what `include` names joined to it. Fails with a
   * SegmentNotFoundError when there's no such segment.
   */
  async read(
    id: string,
    { include = [] }: { include?: readonly SegmentInclusion[] } = {},
    executor: Knex = this.knex,
  ): Promise<SegmentData> {
    const query = executor(TABLE)
      .where(`${TABLE}.id`, id)
      .select<z.input<typeof DbSegments>>(COLUMNS.map((column) => `${TABLE}.${column}`));
    for (const name of include) {
      INCLUSIONS[name].select(query, executor);
    }
    const [segment] = z.decode(DbSegments, await query);
    if (!segment) {
      throw new SegmentNotFoundError();
    }
    return segment;
  }

  /**
   * The segment with `id` and the ids of every member its filter selects now, which are the
   * members the members list shows for `segment:<slug>`. The ids are read whole, by one statement
   * after the segment's, so they are the members the returned segment's filter selects. Fails
   * with a SegmentNotFoundError when there's no such segment.
   */
  async members(id: string, executor: Knex = this.knex): Promise<SegmentMembers> {
    const { segment, members } = await this.membersOf(id, executor);
    const memberIds = MemberIds.parse(await members.query().pluck('members.id'));
    return { segment, memberIds };
  }

  /**
   * Which of `memberIds` the filter of the segment with `id` selects now, read in one statement.
   * An id no member has isn't selected. Fails as `members` does.
   */
  async membersAmong(
    id: string,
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
  async hasMember(id: string, memberId: string, executor: Knex = this.knex): Promise<boolean> {
    return (await this.membersAmong(id, [memberId], executor)).has(memberId);
  }

  /**
   * Adds a segment after the others, and returns it, created now and not yet edited. Its slug is
   * the one `input` gives, or else the first slug minted from its name that no other segment has.
   * Fails with a ValidationError when another segment has the name, when its filter isn't valid
   * NQL or names a segment, or when `input` gives a slug that a filter can't name or that another
   * segment has. Another segment can have the same filter.
   */
  add(
    context: RequestContext,
    input: NewSegment,
    executor: Knex = this.knex,
  ): Promise<SegmentData> {
    return this.tracking.change('add', () =>
      ensureTransaction(executor, async (trx) => {
        const { name, slug, filter } = decodeOrReject(NewSegmentRules, input);
        if (slug !== undefined && !readsBackInFilter(slug)) {
          throw new SlugUnusableError();
        }
        // One time for both, so a new segment's `updated_at` is its `created_at`.
        const now = databaseNow();
        const segment = { id: newId(), name, filter, created_at: now, updated_at: now };
        const added =
          slug === undefined
            ? await this.insertMinted(trx, segment)
            : await this.insertGiven(trx, { ...segment, slug });
        await this.onSegmentUpdated(trx, context, new SegmentAdded(added));
        return added;
      }),
    );
  }

  /**
   * Changes the name, the filter, or both, of the segment with `id`, and returns it, edited now.
   * Its slug and its place stay as they are. Fails with a NotFoundError when there's no such
   * segment, and with a ValidationError when another segment has the name, or when `input` has a
   * slug other than the segment's own, because a segment's slug can't change. A change that
   * leaves the name and the filter as they are changes nothing, so nothing is written or
   * reported, and the segment keeps the time it was last edited.
   */
  edit(
    context: RequestContext,
    id: string,
    input: SegmentEdit,
    executor: Knex = this.knex,
  ): Promise<SegmentData> {
    return this.tracking.change('edit', (attempt) =>
      ensureTransaction(executor, async (trx) => {
        const previous = (await this.lock(id, trx)) ?? notFound();
        const edited = decodeOrReject(
          Segment,
          {
            ...previous,
            name: input.name ?? previous.name,
            filter: input.filter ?? previous.filter,
          },
          previous,
        );
        if (input.slug !== undefined && input.slug !== previous.slug) {
          throw new SlugChangedError();
        }
        const name = input.name === undefined ? previous.name : edited.name;
        const filter = edited.filter.text;
        if (name === previous.name && filter === previous.filter) {
          attempt.unchanged();
          return previous;
        }

        const segment = { ...previous, name, filter, updated_at: databaseNow() };
        attempt.editing(previous, segment);
        try {
          await trx(TABLE)
            .where('id', previous.id)
            .update({ name, filter, updated_at: toDatabaseDate(segment.updated_at) });
        } catch (err) {
          if (uniqueViolationColumn(err, TABLE) === 'name') {
            throw new NameTakenError();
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
  reorder(ids: readonly string[], executor: Knex = this.knex): Promise<SegmentData[]> {
    return this.tracking.change('reorder', () =>
      ensureTransaction(executor, async (trx) => {
        // Nothing may read before the collection's reorder locks the segments: the first plain
        // read fixes what the transaction sees, and could then list a segment deleted since.
        try {
          await this.rows.reorder(trx, {}, ids);
        } catch (err) {
          // The collection's reorder fails with a ValidationError only for an incomplete order.
          if (err instanceof errors.ValidationError) {
            throw new OrderOutOfDateError();
          }
          throw err;
        }
        return this.browse({}, trx);
      }),
    );
  }

  /**
   * Deletes the segment with `id`, and returns it. Fails with a NotFoundError when there's no
   * such segment, and with a ValidationError when a post's pending send names it or an active
   * automation is triggered by it.
   */
  destroy(context: RequestContext, id: string, executor: Knex = this.knex): Promise<SegmentData> {
    return this.tracking.change('delete', () =>
      ensureTransaction(executor, async (trx) => {
        await this.beforeSegmentDeleted(trx, id);
        const segment = (await this.lock(id, trx)) ?? notFound();
        try {
          await trx(TABLE).where('id', segment.id).del();
        } catch (err) {
          if (isForeignKeyViolation(err)) {
            throw new SegmentInUseError();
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
  private async insertGiven(trx: Knex.Transaction, segment: Segment): Promise<SegmentData> {
    const clash = await this.insert(trx, segment);
    if (clash === 'name') {
      throw new NameTakenError();
    }
    if (clash === 'slug') {
      throw new SlugTakenError();
    }
    return z.encode(Segment, segment);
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
    segment: Omit<Segment, 'slug'>,
  ): Promise<SegmentData> {
    // Read first, so that a name whose slugs are mostly taken isn't inserted once for each of them
    const taken = new Set((await this.browse({}, trx)).map(({ slug }) => slug));
    for (const slug of slugsForName(segment.name, taken)) {
      const added = { ...segment, slug };
      const clash = await this.insert(trx, added);
      if (clash === undefined) {
        return z.encode(Segment, added);
      }
      if (clash === 'name') {
        throw new NameTakenError();
      }
    }
    throw new NoFreeSlugError();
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
          ...z.encode(Segment, segment),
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
    id: string,
    executor: Knex,
  ): Promise<{ segment: SegmentData; members: MembersFilter }> {
    const segment = await this.read(id, {}, executor);
    const { filter } = decodeOrReject(Segment, segment, segment);
    return { segment, members: await this.resolveMembersFilter(filter.condition, executor) };
  }

  /** The segment with `id`, if there is one, with its row locked until `trx` ends. */
  private async lock(id: string, trx: Knex.Transaction): Promise<SegmentData | undefined> {
    const row = await trx(TABLE)
      .where('id', id)
      .forUpdate()
      .first<z.input<typeof DbSegment> | undefined>(...COLUMNS);
    return row && z.decode(DbSegment, row);
  }
}
