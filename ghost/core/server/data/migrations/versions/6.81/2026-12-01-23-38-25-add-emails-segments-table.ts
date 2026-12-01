import { addTable } from '../../utils';

export default addTable('emails_segments', {
  id: { type: 'string', maxlength: 24, nullable: false, primary: true },
  email_id: {
    type: 'string',
    maxlength: 24,
    nullable: false,
    references: 'emails.id',
    cascadeDelete: true,
  },
  segment_id: {
    type: 'string',
    maxlength: 24,
    nullable: true,
    references: 'segments.id',
    setNullDelete: true,
  },
  slug: { type: 'string', maxlength: 191, nullable: false },
  name: { type: 'string', maxlength: 191, nullable: false },
  filter: { type: 'text', maxlength: 65535, nullable: false },
  '@@UNIQUE_CONSTRAINTS@@': [['email_id', 'slug']],
});
