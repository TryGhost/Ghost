import type { ResourceType } from '../../../auth/policy/read-rules';

/** A map from a key that holds resources to the type of resource it holds. */
export type ResourceTypes = Readonly<Record<string, ResourceType>>;

/** The resource type each relation of a resource type holds, by the type that holds it. */
export type RelationResourceTypes = Readonly<Partial<Record<ResourceType, ResourceTypes>>>;

/** The resource type under each key at the root of a response, such as `{users: [...]}`. */
export const RESPONSE_RESOURCE_TYPES: ResourceTypes = {
  users: 'user',
  authors: 'user',
  posts: 'post',
  pages: 'page',
  previews: 'post',
  email_posts: 'post',
};

/**
 * The resource type each relation of a resource type holds. A relation that isn't listed is
 * returned as its serialiser left it, along with everything inside it.
 */
export const RELATION_RESOURCE_TYPES: RelationResourceTypes = {
  post: {
    authors: 'user',
    primary_author: 'user',
    post_revisions: 'post_revision',
  },
  page: {
    authors: 'user',
    primary_author: 'user',
    post_revisions: 'post_revision',
  },
  post_revision: {
    author: 'user',
  },
};
