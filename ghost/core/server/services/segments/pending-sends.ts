import errors from '@tryghost/errors';
import ObjectID from 'bson-objectid';
import type { Knex } from 'knex';
import { z } from 'zod';
import { isForeignKeyViolation } from '../../lib/db-errors';
import { type ParsedFilter, parseFilter } from '../../lib/filters';
import { segmentsNamedIn } from './expansion';
import { SegmentId, SegmentSlug } from './models';

const TABLE = 'posts_segments';

const HeldSegments = z.array(z.object({ id: z.string(), segment_id: SegmentId }));

const NamedSegments = z.array(z.object({ id: SegmentId, slug: SegmentSlug, filter: z.string() }));

function parsed(recipientFilter: string): ParsedFilter | undefined {
  try {
    return parseFilter(recipientFilter);
  } catch {
    return undefined;
  }
}

async function namedSegmentIds(trx: Knex.Transaction, recipientFilter: string) {
  const filter = parsed(recipientFilter);
  if (filter === undefined) {
    return [];
  }
  const named = await segmentsNamedIn(filter, async (slugs) =>
    NamedSegments.parse(
      await trx('segments').whereIn('slug', slugs).select('id', 'slug', 'filter'),
    ),
  );
  return named.map(({ id }) => id);
}

export async function holdSegments(
  trx: Knex.Transaction,
  postId: string,
  recipientFilter: string | undefined,
): Promise<void> {
  const named = recipientFilter === undefined ? [] : await namedSegmentIds(trx, recipientFilter);
  const held = HeldSegments.parse(
    await trx(TABLE).where('post_id', postId).select('id', 'segment_id'),
  );

  const released = held.filter((row) => !named.includes(row.segment_id));
  if (released.length > 0) {
    await trx(TABLE)
      .whereIn(
        'id',
        released.map(({ id }) => id),
      )
      .del();
  }

  const added = named.filter((id) => !held.some((row) => row.segment_id === id));
  if (added.length === 0) {
    return;
  }
  try {
    await trx(TABLE).insert(
      added.map((id) => ({ id: new ObjectID().toHexString(), post_id: postId, segment_id: id })),
    );
  } catch (err) {
    if (isForeignKeyViolation(err)) {
      throw new errors.ValidationError({
        message: 'Segment not found.',
        context: 'A segment the recipients name was deleted while the post was being saved.',
        property: 'email_segment',
      });
    }
    throw err;
  }
}

export async function isHeld(executor: Knex, id: SegmentId): Promise<boolean> {
  const row: unknown = await executor(TABLE).where('segment_id', id).first('id');
  return row !== undefined;
}
