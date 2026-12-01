import { createAddColumnMigration } from '../../utils';

export default createAddColumnMigration('user_sessions', 'method', {
  type: 'string',
  maxlength: 50,
  nullable: true,
});
