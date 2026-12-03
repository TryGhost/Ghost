import { addTable } from '../../utils';

export default addTable('posts_segments', {
  post_id: {
    type: 'string',
    maxlength: 24,
    nullable: false,
    references: 'posts.id',
    cascadeDelete: true,
  },
  segment_slug: {
    type: 'string',
    maxlength: 191,
    nullable: false,
    references: 'segments.slug',
  },
  '@@PRIMARY_KEY@@': ['post_id', 'segment_slug'],
});
