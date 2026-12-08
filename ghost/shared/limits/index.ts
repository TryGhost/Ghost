import { defineModule } from '#support/module';
import { LimitService } from '@tryghost/limit-service';
import { loadHostLimits } from './load-host-limits';
import type { LimitsDependencies } from './load-host-limits';

export type { LimitService } from '@tryghost/limit-service';
export type { LimitsDependencies } from './load-host-limits';

/**
 * Ghost's limits. Its public interface is one `LimitService`, built once;
 * each start loads the host's limits into it again.
 */
export const limits = defineModule<LimitsDependencies, LimitService>('Limits', {
  create: () => new LimitService(),
  start: (limitService: LimitService, dependencies: LimitsDependencies) =>
    loadHostLimits(limitService, dependencies),
});
