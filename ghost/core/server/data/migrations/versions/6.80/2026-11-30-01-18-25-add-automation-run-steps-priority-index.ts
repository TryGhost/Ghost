import { createAddIndexMigration } from '../../utils';

export default createAddIndexMigration(
  'automation_run_steps',
  ['status', 'priority', 'ready_at', 'created_at', 'id'],
  // The name knex derives overruns MySQL's 64-character limit.
  { indexName: 'automation_run_steps_status_priority_ready_at_index' },
);
