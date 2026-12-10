import { createAddColumnMigration } from '../../utils';

export default createAddColumnMigration('app_installations', 'slot', {
  type: 'string',
  maxlength: 50,
  nullable: true,
  unique: true,
});
