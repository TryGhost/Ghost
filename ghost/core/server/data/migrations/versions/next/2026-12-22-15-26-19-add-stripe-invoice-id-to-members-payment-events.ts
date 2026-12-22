import { createAddColumnMigration } from '../../utils';

export default createAddColumnMigration('members_payment_events', 'stripe_invoice_id', {
  type: 'string',
  maxlength: 255,
  nullable: true,
  unique: true,
});
