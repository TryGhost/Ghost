import errors from '@tryghost/errors';
import ObjectID from 'bson-objectid';
import type { Knex } from 'knex';
import { z } from 'zod';
import { isForeignKeyViolation } from '../../lib/db-errors';
import { type ParsedFilter, parseFilter } from '../../lib/filters';
import { type SegmentSource, segmentsNamedIn } from './expansion';
import { type Segment, SegmentSlug } from './models';

const TABLE = 'emails_segments';

const SegmentCopies = z.array(z.object({ slug: SegmentSlug, filter: z.string() }));

function parsed(recipientFilter: string): ParsedFilter | undefined {
  try {
    return parseFilter(recipientFilter);
  } catch {
    return undefined;
  }
}

export async function copySegments(
  trx: Knex.Transaction,
  emailId: string,
  recipientFilter: string,
  segments: SegmentSource<Segment>,
): Promise<void> {
  const filter = parsed(recipientFilter);
  if (filter === undefined) {
    return;
  }
  const named = await segmentsNamedIn(filter, segments);
  if (named.length === 0) {
    return;
  }
  try {
    await trx(TABLE).insert(
      named.map((segment) => ({
        id: new ObjectID().toHexString(),
        email_id: emailId,
        segment_id: segment.id,
        slug: segment.slug,
        name: segment.name,
        filter: segment.filter,
      })),
    );
  } catch (err) {
    if (isForeignKeyViolation(err)) {
      throw new errors.ValidationError({
        message: 'Segment not found.',
        context: 'A segment the email names was deleted while the email was being created.',
        property: 'email_segment',
      });
    }
    throw err;
  }
}

export function copiedSegments(executor: Knex, emailId: string): SegmentSource {
  return async (slugs) =>
    SegmentCopies.parse(
      await executor(TABLE)
        .where('email_id', emailId)
        .whereIn('slug', slugs)
        .select('slug', 'filter'),
    );
}
