import type { Frame } from '@tryghost/api-framework';

const models = require('../../../models');

type PostKey = 'id' | 'uuid';

// Ids and uuids only contain word characters and hyphens. Anything else can't be a post, so it
// never reaches the filter.
const POST_KEY = /^[\w-]+$/;

/**
 * Keeps the ids or uuids of posts and pages the caller can list, in the order given, without
 * repeats. The batch stats routes use it so they never count a post the caller can't see.
 *
 * It queries posts the way the posts and pages lists do: with the caller's context and every
 * status they show. Anything that hides a post from a caller's list hides it here too.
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
