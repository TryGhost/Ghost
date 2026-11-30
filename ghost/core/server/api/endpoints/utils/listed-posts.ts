import type { Frame } from '@tryghost/api-framework';

const models = require('../../../models');

type PostKey = 'id' | 'uuid';

// Ids and uuids are word characters and hyphens; any other value names no post, and is dropped
// before it reaches the filter
const POST_KEY = /^[\w-]+$/;

/**
 * The values that name, by `key`, a post or page the caller's posts and pages lists include, in
 * the order asked for and without repeats. A route that answers for a batch of posts it is
 * handed, rather than one it reads, answers for these alone, so it tells the caller nothing
 * about a post it can't list. The posts are found as those lists find them, with the caller's
 * context and every status they show, so whatever narrows what a caller lists narrows these too.
 */
export async function listedPosts(frame: Frame, key: PostKey, values: unknown): Promise<string[]> {
  const wanted = [
    ...new Set(
      (Array.isArray(values) ? values : []).filter(
        (value): value is string => typeof value === 'string' && POST_KEY.test(value),
      ),
    ),
  ];
  if (wanted.length === 0) {
    return [];
  }

  const found = await models.Post.findAll({
    filter: `${key}:[${wanted.map((value) => `'${value}'`).join(',')}]+type:[post,page]+status:[draft,published,scheduled,sent]`,
    columns: ['id', key],
    context: frame.options.context,
  });
  const listed = new Set(found.models.map((post: { get(name: string): string }) => post.get(key)));
  return wanted.filter((value) => listed.has(value));
}
