import errors from '@tryghost/errors';
import type { Knex } from 'knex';
import { z } from 'zod';
import { isForeignKeyViolation } from '../../lib/db-errors';
import { ensureTransaction } from '../../lib/ensure-transaction';

const TABLE = 'posts_segments';

const Slugs = z.array(z.string());

export interface SegmentBindingsChange {
  bound: string[];
  released: string[];
}

export class PostSegmentBindingsService {
  private readonly knex: Knex;

  constructor({ knex }: { knex: Knex }) {
    this.knex = knex;
  }

  async browse(postId: string, executor: Knex = this.knex): Promise<string[]> {
    return Slugs.parse(
      await executor(TABLE).where('post_id', postId).orderBy('segment_slug').pluck('segment_slug'),
    );
  }

  edit(
    postId: string,
    slugs: readonly string[],
    executor: Knex = this.knex,
  ): Promise<SegmentBindingsChange> {
    return ensureTransaction(executor, async (trx) => {
      const current = await this.browse(postId, trx);
      const released = current.filter((slug) => !slugs.includes(slug));
      const bound = slugs.filter((slug) => !current.includes(slug));
      await this.remove(trx, postId, released);
      await this.insert(trx, postId, bound);
      return { bound, released };
    });
  }

  destroy(postId: string, executor: Knex = this.knex): Promise<string[]> {
    return ensureTransaction(executor, async (trx) => {
      const released = await this.browse(postId, trx);
      await this.remove(trx, postId, released);
      return released;
    });
  }

  private async remove(
    trx: Knex.Transaction,
    postId: string,
    slugs: readonly string[],
  ): Promise<void> {
    if (slugs.length === 0) {
      return;
    }
    await trx(TABLE).where('post_id', postId).whereIn('segment_slug', slugs).del();
  }

  private async insert(
    trx: Knex.Transaction,
    postId: string,
    slugs: readonly string[],
  ): Promise<void> {
    if (slugs.length === 0) {
      return;
    }
    try {
      await trx(TABLE).insert(slugs.map((slug) => ({ post_id: postId, segment_slug: slug })));
    } catch (err) {
      if (isForeignKeyViolation(err)) {
        throw new errors.ValidationError({
          message: 'Segment not found.',
          context: `A segment the recipients name does not exist: ${slugs.join(', ')}.`,
          property: 'email_segment',
        });
      }
      throw err;
    }
  }
}
