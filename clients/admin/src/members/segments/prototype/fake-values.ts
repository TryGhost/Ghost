import type { Member } from '@tryghost/admin-x-framework/api/members';

const DAY_MS = 24 * 60 * 60 * 1000;
const UNIT_DAYS: Record<string, number> = { d: 1, w: 7, M: 30, y: 365 };

/** Numbers from 0 to 1, the same ones each time for the same text. */
export function seededRandom(text: string) {
  let state = 2166136261;
  for (const character of text) {
    state = Math.imul(state ^ character.charCodeAt(0), 16777619);
  }
  return () => {
    state = Math.imul(state ^ (state >>> 15), 2246822507) + 0x6d2b79f5;
    state = Math.imul(state ^ (state >>> 13), 3266489909);
    return ((state ^ (state >>> 16)) >>> 0) / 4294967296;
  };
}

/** What a filter compares a key with, such as `>=` and `now-30d`. */
function comparisons(filter: string, key: string) {
  const pattern = new RegExp(
    `(?:^|[+(,])${key.replace('.', '\\.')}:(>=|<=|>|<)?'?(now[+-]\\d+\\w|[^'+,()]+)'?`,
    'g',
  );
  return [...filter.matchAll(pattern)].map(([, operator = '', value]) => ({ operator, value }));
}

function toTime(value: string): number {
  const relative = /^now([+-])(\d+)(\w)$/.exec(value);
  if (relative) {
    const days = Number(relative[2]) * (UNIT_DAYS[relative[3]] ?? 1);
    return Date.now() + (relative[1] === '-' ? -days : days) * DAY_MS;
  }
  const time = Date.parse(value.replace(' ', 'T'));
  return Number.isNaN(time) ? Date.now() : time;
}

/** A value between the bounds a filter sets on a key, or undefined if it sets none. */
function within(
  filter: string,
  key: string,
  random: () => number,
  read: (value: string) => number,
  [least, most]: [number, number],
): number | undefined {
  const found = comparisons(filter, key);
  if (found.length === 0) {
    return undefined;
  }
  let [low, high] = [least, most];
  for (const { operator, value } of found) {
    const bound = read(value);
    if (Number.isNaN(bound)) {
      continue;
    }
    if (operator.startsWith('>')) {
      low = bound;
    } else if (operator.startsWith('<')) {
      high = bound;
    } else {
      return bound;
    }
  }
  if (high <= low) {
    high = low + Math.abs(most - least) / 4;
  }
  return low + random() * (high - low);
}

function listed(filter: string, key: string): string[] {
  const match = new RegExp(`(?:^|[+(,])${key}:(?:\\[([^\\]]*)\\]|'?([^'+,()[\\]]+)'?)`).exec(
    filter,
  );
  return (match?.[1] ?? match?.[2] ?? '')
    .split(',')
    .map((value) => value.replace(/'/g, '').trim())
    .filter(Boolean);
}

const titleCase = (slug: string) =>
  slug
    .split('-')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');

/** A member with made-up values for what a filter asks of it, so its columns look right. */
export function withFilteredValues(member: Member, filter: string): Member {
  const random = seededRandom(filter + member.id);
  const now = Date.now();
  const past: [number, number] = [now - 180 * DAY_MS, now];
  const dateOf = (key: string, range: [number, number]) => {
    const time = within(filter, key, random, toTime, range);
    return time === undefined ? undefined : new Date(time).toISOString();
  };
  const figureOf = (key: string, most: number) => {
    const figure = within(filter, key, random, Number, [0, most]);
    return figure === undefined ? undefined : Math.round(figure);
  };

  const interval = listed(filter, 'subscriptions\\.plan_interval')[0];
  const status = listed(filter, 'subscriptions\\.status')[0];
  const startDate = dateOf('subscriptions.start_date', past);
  const periodEnd = dateOf('subscriptions.current_period_end', [now, now + 90 * DAY_MS]);
  const subscription =
    interval || status || startDate || periodEnd
      ? ({
          ...member.current_subscription,
          plan: { interval: interval === 'month' ? 'month' : 'year' },
          status: status ?? 'active',
          start_date: startDate ?? member.created_at,
          current_period_end: periodEnd ?? new Date(now + 30 * DAY_MS).toISOString(),
        } as Member['current_subscription'])
      : member.current_subscription;
  const labels = listed(filter, 'label');

  return {
    ...member,
    created_at: dateOf('created_at', past) ?? member.created_at,
    last_seen_at: dateOf('last_seen_at', past) ?? member.last_seen_at,
    email_open_rate: figureOf('email_open_rate', 100) ?? member.email_open_rate,
    email_count: figureOf('email_count', 60) ?? member.email_count,
    email_opened_count: figureOf('email_opened_count', 40) ?? member.email_opened_count,
    current_subscription: subscription,
    labels: labels.length
      ? labels.map((slug) => ({ id: slug, slug, name: titleCase(slug), created_at: '' }))
      : member.labels,
  };
}
