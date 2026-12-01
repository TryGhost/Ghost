import { addTable } from '../../utils';

export default addTable('posts_segments', {
  id: { type: 'string', maxlength: 24, nullable: false, primary: true },
  post_id: {
    type: 'string',
    maxlength: 24,
    nullable: false,
    references: 'posts.id',
    cascadeDelete: true,
  },
  segment_id: { type: 'string', maxlength: 24, nullable: false, references: 'segments.id' },
  '@@UNIQUE_CONSTRAINTS@@': [['post_id', 'segment_id']],
});
