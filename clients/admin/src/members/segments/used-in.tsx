import { Link } from '@tryghost/admin-x-framework';
import { type Segment } from '@tryghost/admin-x-framework/api/segments';
import { Fragment } from 'react';

export type UsedByPost = NonNullable<Segment['usage']>['posts'][number];

export function UsedIn({ posts }: { posts: UsedByPost[] }) {
  const scheduled = posts.every(({ status }) => status === 'scheduled') ? 'scheduled ' : '';

  return (
    <>
      the {scheduled}
      {posts.length === 1 ? 'post' : 'posts'}{' '}
      {posts.map((post, index) => (
        <Fragment key={post.id}>
          {index > 0 && (index === posts.length - 1 ? ' and ' : ', ')}
          <Link className="font-semibold text-foreground underline" to={`/editor/post/${post.id}`}>
            {post.title}
          </Link>
        </Fragment>
      ))}
    </>
  );
}
