import { z } from 'zod';
import type { CacheBase } from '@tryghost/adapter-base-cache';
import { defineService } from '#support/service';
import type { SiteDependencies } from '../../../site-dependencies';

export default defineService(
  'Posts Public',
  ({ adapterManager }: Pick<SiteDependencies, 'adapterManager'>) => {
    const config = require('../../../shared/config');
    const events = require('../../lib/common/events');

    const cacheEnabled = z.coerce
      .boolean()
      .parse(config.get('hostSettings:postsPublicCache:enabled'));
    const cache: CacheBase | undefined = cacheEnabled
      ? adapterManager.getAdapter('cache:postsPublic')
      : undefined;

    if (cache) {
      events.on('site.changed', () => {
        cache.reset();
      });
    }

    return { cache };
  },
);
