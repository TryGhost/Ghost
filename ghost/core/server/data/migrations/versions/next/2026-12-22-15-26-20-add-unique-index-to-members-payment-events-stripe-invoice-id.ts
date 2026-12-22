import { addUnique, dropUnique } from '../../../schema/commands';
import { createNonTransactionalMigration } from '../../utils';

// One Stripe invoice is one payment. The index has a migration of its own, as the one that adds the
// column does nothing when the column exists: an upgrade interrupted between the column and the
// index would leave the index missing. `addUnique` counts an index that already exists as added.

const TABLE = 'members_payment_events';

export default createNonTransactionalMigration(
  async function up(knex) {
    await addUnique(TABLE, 'stripe_invoice_id', knex);
  },
  async function down(knex) {
    await dropUnique(TABLE, 'stripe_invoice_id', knex);
  },
);
