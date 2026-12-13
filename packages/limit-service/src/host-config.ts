import camelCase from 'lodash/camelCase.js';
import { DateTime } from 'luxon';
import { z } from 'zod';

import config from './config.ts';
import type { LimitConfig, Subscription } from './types.ts';

/** The largest count a host may set: 2⁵³, the largest integer a number holds with every smaller one. */
const MAX_LIMIT_COUNT = 2n ** 53n;
const MAX_LIMIT_DIGITS = String(MAX_LIMIT_COUNT).length;

/** A count a host may set: an integer from 0 to `MAX_LIMIT_COUNT`, or its digits as text, which are read as it. */
const limitCountSchema = z.union([
  z
    .number()
    .refine((count) => Number.isInteger(count) && count >= 0 && BigInt(count) <= MAX_LIMIT_COUNT),
  // Digits are compared before they become a number, which would round those above the cutoff,
  // and by length first, so a long string is refused without reading it as a whole number.
  z
    .string()
    .refine((digits) => {
      if (!/^\s*\d+\s*$/.test(digits)) {
        return false;
      }
      const significant = digits.trim().replace(/^0+(?=\d)/, '');
      return significant.length <= MAX_LIMIT_DIGITS && BigInt(significant) <= MAX_LIMIT_COUNT;
    })
    .transform(Number),
]);

/** Whether a flag is switched off. The text `'true'` and `'false'` are read as booleans, and null as false. */
const disabledSchema = z.union([
  z.boolean(),
  z.enum(['true', 'false']).transform((disabled) => disabled === 'true'),
  z.null().transform(() => false),
]);

/** The values an allowlist allows, matched exactly. */
const allowlistSchema = z.array(z.string().min(1)).min(1);

/** The message to show in place of the default one. Empty or null means the default. */
const errorSchema = z.string().nullable();

// A limit's kind follows from which of these fields it has, so it may have only one.
// A field set to `undefined` is one left out. Any field not named here, such as a host's
// `currentCountQuery` or `formatter`, is ignored. An `error` that is not text is ignored,
// and the limit keeps its default message.
const limitErrorSchema = errorSchema.optional().catch(undefined);
const flagLimitSchema = z.object({
  disabled: disabledSchema.optional(),
  error: limitErrorSchema,
  allowlist: z.never().optional(),
  max: z.never().optional(),
  maxPeriodic: z.never().optional(),
});
const maxLimitSchema = z.object({
  max: limitCountSchema,
  error: limitErrorSchema,
  allowlist: z.never().optional(),
  maxPeriodic: z.never().optional(),
});
const periodicLimitSchema = z.object({
  maxPeriodic: limitCountSchema,
  error: limitErrorSchema,
  allowlist: z.never().optional(),
  max: z.never().optional(),
});
const allowlistLimitSchema = z.object({
  allowlist: allowlistSchema,
  error: limitErrorSchema,
  max: z.never().optional(),
  maxPeriodic: z.never().optional(),
});
const countedLimitSchema = z.union([maxLimitSchema, periodicLimitSchema, flagLimitSchema]);

/** A key that names a supported limit only once camelCased, such as `Staff`. */
function isRespelled(key: string): boolean {
  const name = camelCase(key);
  return key !== name && Object.hasOwn(config, name);
}

/**
 * The host configuration the limit service accepts, `hostSettings:limits`, by limit name.
 * Absent or null means no limits. A name the service does not know is ignored, and a known
 * name spelled another way, such as `Staff`, is refused. A periodic limit also needs a
 * subscription with an ISO 8601 start, which this schema cannot see.
 *
 * `parseHostLimits` applies the same rules to each limit on its own.
 */
export const hostLimitsSchema = z
  .object({
    members: countedLimitSchema.optional(),
    limitAutomations: countedLimitSchema.optional(),
    newsletters: countedLimitSchema.optional(),
    emails: z.union([periodicLimitSchema, flagLimitSchema]).optional(),
    staff: countedLimitSchema.optional(),
    allStaff: countedLimitSchema.optional(),
    inviteEmails: countedLimitSchema.optional(),
    customIntegrations: flagLimitSchema.optional(),
    customThemes: z.union([allowlistLimitSchema, flagLimitSchema]).optional(),
    uploads: z.union([maxLimitSchema, flagLimitSchema]).optional(),
    limitStripeConnect: flagLimitSchema.optional(),
    limitAnalytics: flagLimitSchema.optional(),
    limitSocialWeb: flagLimitSchema.optional(),
    limitCustomFields: flagLimitSchema.optional(),
    publicSiteAccess: flagLimitSchema.optional(),
  })
  .loose()
  .refine((limits) => !Object.entries(limits).some(([key, limit]) => limit !== undefined && isRespelled(key)), {
    error: 'A limit name is spelled another way',
  })
  .nullish();

export type HostLimits = z.input<typeof hostLimitsSchema>;

/** The message every report of host limit configuration outside `HostLimits` is logged with. */
export const HOST_LIMIT_CONFIG_WARNING = 'Host limit configuration outside the accepted rules';

/**
 * What a report says about a value: its type, and the value itself only where it is a
 * number, a boolean or short text. Arrays give their length and the types of their entries.
 */
export interface ValueDescription {
  type: string;
  value?: string | number | boolean;
  length?: number;
  entryTypes?: string[];
}

/**
 * One value outside `HostLimits`. `limitLoaded` is false when the entry the host wrote was
 * not loaded. Its feature is then unlimited, unless the same limit is also written under its
 * exact name; for `limits-not-object`, no limit was loaded. Which other fields a problem has
 * depends on its code.
 */
export interface HostLimitProblem {
  code:
    | 'limits-not-object'
    | 'limit-not-object'
    | 'limit-name-respelled'
    | 'count-coerced'
    | 'count-refused'
    | 'disabled-coerced'
    | 'disabled-refused'
    | 'allowlist-refused'
    | 'kind-conflict'
    | 'kind-not-supported'
    | 'emails-max'
    | 'periodic-without-subscription'
    | 'start-not-iso'
    | 'error-not-text';
  limitLoaded: boolean;
  /** The limit's name as Ghost knows it. */
  limit?: string;
  /** The key the host wrote, where it differs from the name. */
  key?: string;
  field?: string;
  value?: ValueDescription;
  /** The fields that conflict, for `kind-conflict`. */
  fields?: string[];
}

export interface ParsedHostLimits {
  /** The host's valid limits, for `loadLimits`, with every value in its accepted form. */
  limits: Record<string, LimitConfig>;
  /** The subscription periodic limits count from, when the host set one with an ISO 8601 start. */
  subscription?: Subscription;
  problems: HostLimitProblem[];
}

/** The host fields a limit reads. Any other field is ignored. */
const limitFieldsSchema = z.object({
  max: z.unknown().optional(),
  maxPeriodic: z.unknown().optional(),
  disabled: z.unknown().optional(),
  allowlist: z.unknown().optional(),
  error: z.unknown().optional(),
});
type LimitFields = z.infer<typeof limitFieldsSchema>;

// The same top-level object rule as `hostLimitsSchema`, so both accept the same values.
const hostLimitsMapSchema = z.looseObject({});

/** The host subscription's start, as written, and the subscription when that start is ISO 8601. */
interface HostSubscription {
  start: unknown;
  subscription?: Subscription;
}

function readSubscription(hostSubscription: unknown): HostSubscription {
  const start =
    typeof hostSubscription === 'object' && hostSubscription !== null && 'start' in hostSubscription
      ? hostSubscription.start
      : undefined;
  if (typeof start === 'string' && DateTime.fromISO(start).isValid) {
    return { start, subscription: { startDate: start, interval: 'month' } };
  }
  return { start };
}

/**
 * Reads `hostSettings:limits` and `hostSettings:subscription` into what `loadLimits` takes.
 * Each limit is read on its own: a valid one is loaded in its accepted form, and an invalid
 * one is left out, so its feature is unlimited, with one problem that names it and the
 * reason. Values the rules convert or ignore are reported too. It never throws for data
 * such as parsed JSON configuration; it does not guard against accessors that throw.
 */
export function parseHostLimits(
  hostLimits: unknown,
  { subscription: hostSubscription }: { subscription?: unknown } = {},
): ParsedHostLimits {
  const { start, subscription } = readSubscription(hostSubscription);
  const problems: HostLimitProblem[] = [];
  const limits: Record<string, LimitConfig> = {};

  if (hostLimits === undefined || hostLimits === null) {
    // A host without limits, such as a self-hosted site.
    return { limits, subscription, problems };
  }

  const parsed = hostLimitsMapSchema.safeParse(hostLimits);
  if (!parsed.success) {
    problems.push({ code: 'limits-not-object', limitLoaded: false, value: describe(hostLimits) });
    return { limits, subscription, problems };
  }

  for (const [key, value] of Object.entries(parsed.data)) {
    const name = camelCase(key);
    if (!Object.hasOwn(config, name) || value === undefined) {
      // A limit this version does not know, which a newer one may, or one left out.
      continue;
    }
    if (key !== name) {
      problems.push({ code: 'limit-name-respelled', limitLoaded: false, limit: name, key });
      continue;
    }
    const read = readLimit(name, value, start, subscription);
    problems.push(...read.problems);
    if (read.limit) {
      limits[name] = read.limit;
    }
  }

  return { limits, subscription, problems };
}

/** One limit in its accepted form, or nothing when it is refused, and what was wrong with it. */
function readLimit(
  name: string,
  value: unknown,
  start: unknown,
  subscription: Subscription | undefined,
): { limit?: LimitConfig; problems: HostLimitProblem[] } {
  const refuse = (problem: Omit<HostLimitProblem, 'limit' | 'limitLoaded'>) => ({
    problems: [{ ...problem, limitLoaded: false, limit: name }],
  });

  const parsed = limitFieldsSchema.safeParse(value);
  if (!parsed.success || Array.isArray(value)) {
    return refuse({ code: 'limit-not-object', value: describe(value) });
  }
  const fields: LimitFields = parsed.data;

  const kinds = (['allowlist', 'max', 'maxPeriodic'] as const).filter((kind) => fields[kind] !== undefined);
  if (kinds.length > 1) {
    return refuse({ code: 'kind-conflict', fields: kinds });
  }
  const [kind] = kinds;
  const counts = typeof config[name]?.currentCountQuery === 'function';
  const limit: LimitConfig = {};
  const problems: HostLimitProblem[] = [];

  if (kind === 'allowlist') {
    if (name !== 'customThemes') {
      return refuse({ code: 'kind-not-supported', field: kind });
    }
    const allowlist = allowlistSchema.safeParse(fields.allowlist);
    if (!allowlist.success) {
      return refuse({ code: 'allowlist-refused', field: kind, value: describe(fields.allowlist) });
    }
    limit.allowlist = allowlist.data;
  } else if (kind === 'max' || kind === 'maxPeriodic') {
    const written = fields[kind];
    if (!counts) {
      return refuse({ code: 'kind-not-supported', field: kind });
    }
    if (kind === 'max' && name === 'emails') {
      return refuse({ code: 'emails-max', field: kind });
    }
    // Uploads compare a file's size, not a count over a period, so a periodic limit means nothing.
    if (kind === 'maxPeriodic' && name === 'uploads') {
      return refuse({ code: 'kind-not-supported', field: kind });
    }
    const count = limitCountSchema.safeParse(written);
    if (!count.success) {
      return refuse({ code: 'count-refused', field: kind, value: describe(written) });
    }
    if (kind === 'maxPeriodic' && !subscription) {
      return start
        ? refuse({ code: 'start-not-iso', field: 'subscription.start', value: describe(start) })
        : refuse({ code: 'periodic-without-subscription' });
    }
    if (typeof written === 'string') {
      problems.push({ code: 'count-coerced', limitLoaded: true, limit: name, field: kind, value: describe(written) });
    }
    limit[kind] = count.data;
  } else if (fields.disabled !== undefined) {
    // Only a flag reads `disabled`. Next to another kind it is ignored.
    const disabled = disabledSchema.safeParse(fields.disabled);
    if (!disabled.success) {
      return refuse({ code: 'disabled-refused', field: 'disabled', value: describe(fields.disabled) });
    }
    if (typeof fields.disabled === 'string') {
      problems.push({
        code: 'disabled-coerced',
        limitLoaded: true,
        limit: name,
        field: 'disabled',
        value: describe(fields.disabled),
      });
    }
    limit.disabled = disabled.data;
  }

  if (fields.error !== undefined) {
    const error = errorSchema.safeParse(fields.error);
    if (!error.success) {
      // The host's own wording, so only its type is reported.
      problems.push({
        code: 'error-not-text',
        limitLoaded: true,
        limit: name,
        field: 'error',
        value: { type: typeOf(fields.error) },
      });
    } else if (error.data) {
      limit.error = error.data;
    }
  }

  return { limit, problems };
}

/**
 * The value a report names. Numbers and booleans are plan data and reported as they are.
 * Text is quoted only when it is short, so a report never carries a host's prose.
 */
function describe(value: unknown): ValueDescription {
  if (typeof value === 'number' || typeof value === 'boolean') {
    return { type: typeof value, value };
  }
  if (typeof value === 'string') {
    return value.length <= 32
      ? { type: 'string', value, length: value.length }
      : { type: 'string', length: value.length };
  }
  if (Array.isArray(value)) {
    return { type: 'array', length: value.length, entryTypes: [...new Set(value.map(typeOf))] };
  }
  return { type: typeOf(value) };
}

function typeOf(
  value: unknown,
): 'number' | 'boolean' | 'string' | 'array' | 'null' | 'undefined' | 'object' | 'function' | 'symbol' | 'bigint' {
  if (value === null) {
    return 'null';
  }
  if (Array.isArray(value)) {
    return 'array';
  }
  return typeof value;
}
