import errors from '@tryghost/errors';
import type { LimitService, Subscription } from '@tryghost/limit-service';
import type { Logger } from '#foundation/logging';

type LoadLimitsOptions = Parameters<LimitService['loadLimits']>[0];

/** What the limits module needs to start. Bootstrap passes Ghost's own; tests pass fakes. */
export interface LimitsDependencies {
  /**
   * Ghost's config. Only `hostSettings:*` keys are read, on each start. Their
   * values are unchecked host configuration: the billing settings are checked
   * before use, the subscription start is made a string, and the limits pass
   * through as set.
   */
  readonly config: { get(key: string): unknown };
  /** The database the limit service counts usage in. Starting does not query it. */
  readonly db: LoadLimitsOptions['db'];
  /** Warns when the host's limits are configured incorrectly. */
  readonly logging: Pick<Logger, 'warn'>;
}

const DEFAULT_HELP_LINK = 'https://ghost.org/help/';

/**
 * Loads the host's limits into `limitService`. An incorrectly configured limit
 * is logged as a warning, so it does not stop Ghost booting. Loading stops at
 * that limit: the limits before it stay active, and it and the ones after it
 * are not loaded. Any other failure is thrown.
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

  let subscription: Subscription | undefined;
  if (config.get('hostSettings:subscription')) {
    subscription = {
      startDate: startText(config.get('hostSettings:subscription:start')),
      interval: 'month',
    };
  }

  // Each limit's own configuration is passed through as the host set it,
  // unchecked. The limit service acts on values its type does not allow: a
  // string `max` such as "2" is enforced and reported as "2", `disabled:
  // "false"` disables the feature, and an entry that is not an object becomes
  // a flag limit. Validating or converting them here would change which limits
  // apply, so this cast stays until the limit service declares what host
  // configuration it accepts (PLA-703). It rejects some invalid limits, such as a
  // periodic limit without a subscription, with an IncorrectUsageError.
  const hostLimits = config.get('hostSettings:limits');
  const limits = (
    hostLimits !== null && typeof hostLimits === 'object' ? hostLimits : {}
  ) as LoadLimitsOptions['limits'];

  try {
    limitService.loadLimits({ limits, subscription, db, helpLink, errors });
  } catch (error) {
    if (error instanceof errors.IncorrectUsageError) {
      logging.warn(error);
    } else {
      throw error;
    }
  }
}

/**
 * The subscription start as text, without changing what the limit service does
 * with it: it checks only that the start is truthy, then parses it as text. A
 * missing or falsy start stays falsy, so a periodic limit is still rejected
 * with an IncorrectUsageError, which is warned about above. A truthy start
 * whose text is empty, such as `[]`, or that has no text, such as
 * `{"toString": null}`, must stay truthy without stopping boot, so it becomes
 * another text that does not parse as a date either.
 */
function startText(start: unknown): string {
  if (typeof start === 'string') {
    return start;
  }
  if (!start) {
    return '';
  }
  try {
    return String(start) || 'unparsable';
  } catch {
    return 'unparsable';
  }
}
