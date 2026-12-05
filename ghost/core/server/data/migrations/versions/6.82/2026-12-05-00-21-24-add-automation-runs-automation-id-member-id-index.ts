import { createAddIndexMigration } from '../../utils';

export default createAddIndexMigration('automation_runs', ['automation_id', 'member_id']);
