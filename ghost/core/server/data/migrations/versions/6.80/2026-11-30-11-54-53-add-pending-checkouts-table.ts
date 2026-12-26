import { addTable } from '../../utils';

export default addTable('pending_checkouts', {
  id: { type: 'string', maxlength: 24, nullable: false, primary: true },
  payload: { type: 'text', maxlength: 65535, nullable: false },
  created_at: { type: 'dateTime', nullable: false },
  expires_at: { type: 'dateTime', nullable: false, index: true },
});
