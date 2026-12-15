import errors from '@tryghost/errors';
import { HOST_LIMIT_CONFIG_WARNING, parseHostLimits } from '@tryghost/limit-service';
import type { LimitService } from '@tryghost/limit-service';
import type { Logger } from '#foundation/logging';

type LoadLimitsOptions = Parameters<LimitService['loadLimits']>[0];

/** What the limits module needs to start. Bootstrap passes Ghost's own; tests pass fakes. */
export interface LimitsDependencies {
  /**
   * Ghost's config. Only `hostSettings:*` keys are read, on each start. Their
   * values are unchecked host configuration: the billing settings are checked
   * before use, and the limit service parses the limits and the subscription.
   */
  readonly config: { get(key: string): unknown };
  /** The database the limit service counts usage in. Starting does not query it. */
  readonly db: LoadLimitsOptions['db'];
  /** Warns when the host's limits are configured incorrectly. */
  readonly logging: Pick<Logger, 'warn'>;
}

const DEFAULT_HELP_LINK = 'https://ghost.org/help/';

/**
 * Loads the host's limits into `limitService`. The limit service reads each
 * limit on its own and leaves out an invalid one, so its feature is unlimited
 * and the rest still load. Each problem the parse reports is logged as a
 * warning with one message: one per refused entry, with its first reason, and
 * each conversion or ignored non-text `error` on an entry that loads. Parsing
 * never throws, so a misconfigured host still boots.
 */
export function loadHostLimits(
  limitService: LimitService,
  { config, db, logging }: LimitsDependencies,
): void {
  // Only an explicitly enabled billing URL replaces the default help link.
  const billingUrl = config.get('hostSettings:billing:url');
  const helpLink =
    config.get('hostSettings:billing:enabled') === true &&
    typeof billingUrl === 'string' &&
    billingUrl !== ''
      ? billingUrl
      : DEFAULT_HELP_LINK;

  const { limits, subscription, problems } = parseHostLimits(config.get('hostSettings:limits'), {
    subscription: config.get('hostSettings:subscription'),
  });
  for (const problem of problems) {
    logging.warn({ hostLimitConfig: problem }, HOST_LIMIT_CONFIG_WARNING);
  }

  limitService.loadLimits({ limits, subscription, db, helpLink, errors });
}
