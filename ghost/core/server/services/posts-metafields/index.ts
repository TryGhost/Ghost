import errors from '@tryghost/errors';
import { CUSTOM_NAMESPACE } from '@tryghost/metafield-types/identity';
import { defineService } from '#support/service';
import { metafieldsFor } from '../members-metafields/metafields/metafields';
import type { CountLimit } from '../members-metafields/metafields/namespaces';
import { GHOST } from '../members-metafields/metafields/parties';
import { metafieldsTracking } from '../members-metafields/metafields/tracking';
import { meter, tracer } from '../../lib/tracing';
import { POSTS_RESOURCE } from './resource';

// Throwaway spike: posts as a second resource with metafields, wired from the members core.

const MAX_DEFINITIONS = 20;

const definitionLimit: CountLimit = {
  kind: 'count',
  async assertRoom(held, adding) {
    if (held + adding > MAX_DEFINITIONS) {
      throw new errors.HostLimitError({
        message: `Post fields are limited to ${MAX_DEFINITIONS} per site.`,
      });
    }
  },
};

export default defineService('PostsMetafields', () =>
  metafieldsFor(POSTS_RESOURCE, {
    knex: require('../../data/db').knex,
    namespaces: [{ namespace: CUSTOM_NAMESPACE, owner: GHOST, limits: [], grants: [] }],
    definitionLimit,
    maxDefinitions: () => MAX_DEFINITIONS,
    onDefinitionUpdated: async () => {},
    onValuesWritten: async () => {},
    tracking: metafieldsTracking(POSTS_RESOURCE, { tracer, meter }),
    labs: require('../../../shared/labs'),
  }),
);
