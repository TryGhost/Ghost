import { combineTransactionalMigrations, removeSetting } from '../../utils';

export default combineTransactionalMigrations(removeSetting('version_notifications'));
