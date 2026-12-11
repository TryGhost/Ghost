import { createAddColumnMigration } from '../../utils';

export default createAddColumnMigration('app_installations', 'session_revision', {
  type: 'integer',
  nullable: false,
  unsigned: true,
  defaultTo: 0,
});
