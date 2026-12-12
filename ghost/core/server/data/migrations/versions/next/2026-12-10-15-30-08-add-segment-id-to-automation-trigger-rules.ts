import { createAddColumnMigration } from '../../utils';

export default createAddColumnMigration(
  'automation_trigger_rules',
  'segment_id',
  {
    type: 'string',
    maxlength: 24,
    nullable: true,
    references: 'segments.id',
    restrictDelete: true,
  },
  { algorithm: 'auto' },
);
