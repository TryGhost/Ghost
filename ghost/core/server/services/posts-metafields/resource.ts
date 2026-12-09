import type { MetafieldResource } from '../members-metafields/metafields/resource';

// Throwaway spike: posts as a second resource with metafields. Apart from the wiring, so the post
// model can read it at require time without building the services.

export const POSTS_RESOURCE: MetafieldResource = {
  name: 'posts',
  tables: {
    fields: 'posts_metafields',
    values: 'posts_metafield_values',
  },
  idColumn: 'post_id',
  storesMemberLevel: false,
};
