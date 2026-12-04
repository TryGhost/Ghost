import logging from '@tryghost/logging';
import { createTransactionalMigration } from '../../utils';

// The previous migration adds `content_width` to newsletters with `default`, the width a new
// newsletter gets. Newsletters render today with the 20px gutter that `wide` stands for, so the
// newsletters a site already has are set to `wide`, which keeps how they look.
//
// It runs straight after the column is added, when every newsletter holds `default`: Ghost
// doesn't serve requests until its migrations finish, so no newsletter can be added in between,
// and running it again on that boot sets the same newsletters to `wide`. The newsletters table
// holds a handful of rows on any site, so one update covers them.

export default createTransactionalMigration(
  async function up(knex) {
    const updated = await knex('newsletters')
      .where('content_width', 'default')
      .update({ content_width: 'wide' });

    logging.info(`Set content_width to wide for ${updated} existing newsletters`);
  },
  async function down() {
    logging.info('Keeping newsletter content widths until the column is dropped');
  },
);
