import ObjectId from 'bson-objectid';
import type { GhostLogger } from '@tryghost/logging';
import type { Knex } from 'knex';
import { z } from 'zod';
import { databaseNow, toDatabaseDate } from '../../../lib/db-types/date';
import { DbJson } from '../../../lib/db-types/json';
import type { StripeTracking } from '../tracking';
import { PENDING_CHECKOUT_LIFETIME, PendingCheckout } from './models';
import './schema';

const Payload = DbJson(PendingCheckout);

/**
 * A delete that names more ids than MySQL's `eq_range_index_dive_limit` (200) is planned from index
 * statistics, which can lose the primary key. Measured on MySQL 8.4: a delete within the limit
 * scans the whole table only while it holds a few hundred rows, which takes a few milliseconds.
 */
const DELETE_BATCH = 200;

export class PendingCheckoutRepository {
  readonly #db: { readonly knex: Knex };
  readonly #logging: Pick<GhostLogger, 'warn'>;
  readonly #tracking: Pick<StripeTracking, 'pendingCheckoutsCleanUp'>;

  constructor({
    db,
    logging,
    tracking,
  }: {
    db: { readonly knex: Knex };
    logging: Pick<GhostLogger, 'warn'>;
    tracking: Pick<StripeTracking, 'pendingCheckoutsCleanUp'>;
  }) {
    this.#db = db;
    this.#logging = logging;
    this.#tracking = tracking;
  }

  async create(checkout: PendingCheckout): Promise<string> {
    const id = new ObjectId().toHexString();
    const now = databaseNow();
    await this.#db.knex('pending_checkouts').insert({
      id,
      payload: z.encode(Payload, checkout),
      created_at: toDatabaseDate(now),
      expires_at: toDatabaseDate(now.getTime() + PENDING_CHECKOUT_LIFETIME),
    });
    return id;
  }

  /**
   * Returns null when there's no checkout with `id`, and when there's one this version of Ghost
   * can't read, as a later version may have written before a downgrade, which is logged.
   */
  async get(id: string): Promise<PendingCheckout | null> {
    const row = await this.#db.knex('pending_checkouts').where({ id }).first('payload');
    if (!row) {
      return null;
    }
    const read = Payload.safeParse(row.payload);
    if (!read.success) {
      this.#logging.warn(
        {
          event: { name: 'pending_checkouts.unreadable' },
          err: read.error,
          pending_checkout_id: id,
        },
        "Ignored a pending checkout this version of Ghost can't read",
      );
      return null;
    }
    return read.data;
  }

  /**
   * Deletes the expired checkouts by id, in primary key order, so two Ghost processes cleaning up at
   * once wait on each other rather than deadlock.
   */
  async cleanUp(): Promise<void> {
    await this.#tracking.pendingCheckoutsCleanUp(async (attempt) => {
      let deleted = 0;
      let ids: string[];
      do {
        const now = toDatabaseDate(databaseNow());
        ids = await this.#db
          .knex('pending_checkouts')
          .where('expires_at', '<', now)
          .orderBy('id')
          .limit(DELETE_BATCH)
          .pluck('id');
        deleted += await this.#db
          .knex('pending_checkouts')
          .whereIn('id', ids)
          .where('expires_at', '<', now)
          .del();
      } while (ids.length === DELETE_BATCH);
      attempt.deleted(deleted);
    });
  }
}
