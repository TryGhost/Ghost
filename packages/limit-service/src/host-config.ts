import camelCase from 'lodash/camelCase.js';
import { DateTime } from 'luxon';
import { z } from 'zod';

import config from './config.ts';
import type { CurrentCountQuery, Formatter, LimitConfig, Subscription } from './types.ts';

/** A count a host may set: a whole number, or its digits as text, which are read as it. */
const limitCountSchema = z.union([
  z.int().nonnegative(),
  z.string().regex(/^\s*\d+\s*$/),
]);

/** Whether a flag is switched off. The text `'true'` and `'false'` are read as booleans. */
const disabledSchema = z.union([z.boolean(), z.enum(['true', 'false']), z.null()]);

/** The values an allowlist allows, matched exactly. */
const allowlistSchema = z.array(z.string().min(1)).min(1);

/** The message to show in place of the default one. Empty or null means the default. */
const errorSchema = z.string().nullable();

// A limit's kind follows from which of these fields it has, so it may have only one.
const flagLimitSchema = z.object({
  disabled: disabledSchema.optional(),
  error: errorSchema.optional(),
  allowlist: z.never().optional(),
  max: z.never().optional(),
  maxPeriodic: z.never().optional(),
});
const maxLimitSchema = z.object({
  max: limitCountSchema,
  error: errorSchema.optional(),
  allowlist: z.never().optional(),
  maxPeriodic: z.never().optional(),
});
const periodicLimitSchema = z.object({
  maxPeriodic: limitCountSchema,
  error: errorSchema.optional(),
  allowlist: z.never().optional(),
  max: z.never().optional(),
});
const allowlistLimitSchema = z.object({
  allowlist: allowlistSchema,
  error: errorSchema.optional(),
  max: z.never().optional(),
  maxPeriodic: z.never().optional(),
});
const countedLimitSchema = z.union([maxLimitSchema, periodicLimitSchema, flagLimitSchema]);

/**
 * The host configuration the limit service accepts, `hostSettings:limits`, by limit name.
 * A periodic limit also needs a subscription with an ISO 8601 start.
 *
 * Ghost still applies configuration outside it as it always has. `parseHostLimits` reports
 * every such value, so production can show which sites have one before PLA-703 refuses them.
 */
export const hostLimitsSchema = z.object({
  members: countedLimitSchema.optional(),
  limitAutomations: countedLimitSchema.optional(),
  newsletters: countedLimitSchema.optional(),
  emails: z.union([periodicLimitSchema, flagLimitSchema]).optional(),
  staff: countedLimitSchema.optional(),
  allStaff: countedLimitSchema.optional(),
  inviteEmails: countedLimitSchema.optional(),
  customIntegrations: flagLimitSchema.optional(),
  customThemes: z.union([allowlistLimitSchema, flagLimitSchema]).optional(),
  uploads: countedLimitSchema.optional(),
  limitStripeConnect: flagLimitSchema.optional(),
  limitAnalytics: flagLimitSchema.optional(),
  limitSocialWeb: flagLimitSchema.optional(),
  limitCustomFields: flagLimitSchema.optional(),
  publicSiteAccess: flagLimitSchema.optional(),
});

export type HostLimits = z.input<typeof hostLimitsSchema>;

/** The message every report of configuration outside `HostLimits` is logged with. */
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
 * One value outside `HostLimits`. `question` is the production question in PLA-703's
 * proposal it answers, where it answers one.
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
    | 'error-not-text'
    | 'count-override'
    | 'limits-not-loaded';
  question?: 1 | 2 | 3 | 4 | 5 | 6 | 7;
  /** The limit's name as Ghost knows it. */
  limit?: string;
  /** The key the host wrote, where it differs from the name. */
  key?: string;
  field?: string;
  value?: ValueDescription;
  /** Limits named by the problem, such as those not loaded. */
  limits?: string[];
}

export interface ParsedHostLimits {
  /** The host's limits, for `loadLimits`: each applies as it would have unparsed. */
  limits: Record<string, LimitConfig>;
  /** The names of the supported limits the host configured, in loading order. */
  names: string[];
  problems: HostLimitProblem[];
}

/** The host fields a limit reads, kept as written. Any other field is never read. */
const limitFieldsSchema = z.object({
  max: z.unknown().optional(),
  maxPeriodic: z.unknown().optional(),
  disabled: z.unknown().optional(),
  allowlist: z.unknown().optional(),
  error: z.unknown().optional(),
  currentCountQuery: z.unknown().optional(),
  formatter: z.unknown().optional(),
});

const hostLimitsMapSchema = z.record(z.string(), z.unknown());

/**
 * Reads `hostSettings:limits` into the limits `loadLimits` takes, and reports every value
 * outside `HostLimits`. Nothing is refused or converted: each limit applies as it did before
 * this was read, including the ones reported, and loading still stops at the first limit
 * the service cannot set up. It never throws.
 */
export function parseHostLimits(
  hostLimits: unknown,
  { subscription }: { subscription?: Subscription } = {},
): ParsedHostLimits {
  const problems: HostLimitProblem[] = [];
  const parsed = hostLimitsMapSchema.safeParse(hostLimits);

  if (!parsed.success || Array.isArray(hostLimits)) {
    // A host without limits sets none. Anything else that is not an object of limits
    // has never loaded any, which is worth knowing.
    if (hostLimits !== undefined && hostLimits !== null) {
      problems.push({ code: 'limits-not-object', value: describe(hostLimits) });
    }
    return { limits: {}, names: [], problems };
  }

  const limits: Record<string, LimitConfig> = {};
  const names: string[] = [];

  for (const [key, value] of Object.entries(parsed.data)) {
    const name = camelCase(key);
    const known = Object.hasOwn(config, name);
    if (known && !names.includes(name)) {
      names.push(name);
    }

    const fields = limitFieldsSchema.safeParse(value);
    // A limit that is not an object has always loaded as a flag without settings.
    limits[key] = fields.success && !Array.isArray(value) ? limitConfig(fields.data) : {};

    if (!known) {
      // A limit this version does not know, which a newer one may.
      continue;
    }
    if (key !== name) {
      // Loaded under its name, without the settings written under this key.
      problems.push({ code: 'limit-name-respelled', question: 5, limit: name, key });
      continue;
    }
    if (!fields.success || Array.isArray(value)) {
      problems.push({ code: 'limit-not-object', limit: name, value: describe(value) });
      continue;
    }
    problems.push(...checkLimit(name, fields.data, subscription));
  }

  return { limits, names, problems };
}

type LimitFields = z.infer<typeof limitFieldsSchema>;

/** Settings the limit service reads, as written, except a host's count or formatter. */
function limitConfig(fields: LimitFields): LimitConfig {
  const { currentCountQuery, formatter, ...settings } = fields;
  const result: LimitConfig = { ...settings };

  // A host's count query or formatter has always replaced Ghost's. One that is not a
  // function cannot be called: an empty one leaves the limit without one, and any other
  // fails where it would be called, as calling it did.
  if ('currentCountQuery' in fields) {
    result.currentCountQuery = callable(
      currentCountQuerySchema,
      currentCountQuery,
      'this.currentCountQueryFn is not a function',
    );
  }
  if ('formatter' in fields) {
    result.formatter = callable(formatterSchema, formatter, 'formatter is not a function');
  }
  return result;
}

const currentCountQuerySchema = z.custom<CurrentCountQuery>((value) => typeof value === 'function');
const formatterSchema = z.custom<Formatter>((value) => typeof value === 'function');

/** A host's function as it is, nothing for an empty value, and one that fails for any other. */
function callable<T>(schema: z.ZodType<T>, value: unknown, message: string): T | (() => never) | undefined {
  if (!value) {
    return undefined;
  }
  const parsed = schema.safeParse(value);
  if (parsed.success) {
    return parsed.data;
  }
  return () => {
    // A native TypeError on purpose: it is what calling the host's value threw.
    // oxlint-disable-next-line ghost/ghost-custom/ghost-error-usage
    throw new TypeError(message);
  };
}

function checkLimit(
  name: string,
  fields: LimitFields,
  subscription: Subscription | undefined,
): HostLimitProblem[] {
  const problems: HostLimitProblem[] = [];
  const kinds = (['allowlist', 'max', 'maxPeriodic'] as const).filter((kind) => kind in fields);
  const counts = typeof config[name]?.currentCountQuery === 'function';

  if (kinds.length > 1) {
    problems.push({ code: 'kind-conflict', question: 4, limit: name, limits: [...kinds] });
  }

  for (const field of ['max', 'maxPeriodic'] as const) {
    if (!(field in fields)) {
      continue;
    }
    const value = fields[field];
    if (!limitCountSchema.safeParse(value).success) {
      problems.push({ code: 'count-refused', question: 1, limit: name, field, value: describe(value) });
    } else if (typeof value === 'string') {
      problems.push({ code: 'count-coerced', question: 1, limit: name, field, value: describe(value) });
    }
    if (!counts) {
      problems.push({ code: 'kind-not-supported', limit: name, field });
    }
  }

  if ('allowlist' in fields) {
    if (!allowlistSchema.safeParse(fields.allowlist).success) {
      problems.push({
        code: 'allowlist-refused',
        question: 3,
        limit: name,
        field: 'allowlist',
        value: describe(fields.allowlist),
      });
    }
    if (name !== 'customThemes') {
      problems.push({ code: 'kind-not-supported', limit: name, field: 'allowlist' });
    }
  }

  // The kind the service builds, by the order it checks the fields in.
  const kind = kinds[0];

  if (kind === 'max' && name === 'emails') {
    problems.push({ code: 'emails-max', question: 6, limit: name, field: 'max' });
  }

  if (kind === 'maxPeriodic' && counts) {
    if (!subscription?.startDate) {
      problems.push({ code: 'periodic-without-subscription', question: 6, limit: name });
    } else if (!DateTime.fromISO(subscription.startDate).isValid) {
      problems.push({
        code: 'start-not-iso',
        question: 6,
        limit: name,
        field: 'subscription.start',
        value: describe(subscription.startDate),
      });
    }
  }

  if (kind === undefined && 'disabled' in fields) {
    const parsed = disabledSchema.safeParse(fields.disabled);
    if (!parsed.success) {
      problems.push({
        code: 'disabled-refused',
        question: 2,
        limit: name,
        field: 'disabled',
        value: describe(fields.disabled),
      });
    } else if (typeof parsed.data === 'string') {
      problems.push({
        code: 'disabled-coerced',
        question: 2,
        limit: name,
        field: 'disabled',
        value: describe(fields.disabled),
      });
    }
  }

  if ('error' in fields && !errorSchema.safeParse(fields.error).success) {
    // The host's own wording, so only its type is reported.
    problems.push({ code: 'error-not-text', limit: name, field: 'error', value: { type: typeOf(fields.error) } });
  }

  for (const field of ['currentCountQuery', 'formatter'] as const) {
    if (field in fields) {
      problems.push({ code: 'count-override', limit: name, field, value: { type: typeOf(fields[field]) } });
    }
  }

  return problems;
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
