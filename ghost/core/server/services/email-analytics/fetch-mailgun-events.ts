// @ts-expect-error This module lacks type definitions.
import MailgunClient from '../../lib/mailgun/mailgun-client';

const DEFAULT_EVENT_FILTER = 'delivered OR opened OR failed OR unsubscribed OR complained';
const PAGE_LIMIT = 300;
/** MailgunClient adds this tag to every email it sends. */
const GHOST_EMAIL_TAG = 'ghost-email';

type FetchMailgunEventsOptions = {
  config: { get: (key: string) => unknown };
  settings: { get: (key: string) => unknown };
  tags: string[];
  batchHandler: Function;
  /** Per-domain soft maximum. We stop fetching a domain after we reached the maximum AND received at least one event after begin (not equal) to prevent deadlocks. */
  maxEvents?: number;
  begin?: Date;
  end?: Date;
  events?: string[];
  signal?: AbortSignal;
};

function permutations(items: string[]): string[][] {
  if (items.length <= 1) {
    return [items];
  }
  return items.flatMap((item, index) =>
    permutations(items.toSpliced(index, 1)).map((rest) => [item, ...rest]),
  );
}

/**
 * Spam complaints from Yahoo and AT&T reach Mailgun as feedback reports, and Mailgun stores their
 * tags as one comma-joined tag ("ghost-email,bulk-email"). Its filter only matches that tag as a
 * whole, and the order varies, so every order is listed.
 */
function buildTagsFilter(tags: string[], includesComplaints: boolean) {
  const allTags = tags.join(' AND ');
  if (!includesComplaints) {
    return allTags;
  }
  const joinedTags = permutations([GHOST_EMAIL_TAG, ...tags]).map(
    (order) => `"${order.join(',')}"`,
  );
  return [`(${allTags})`, ...joinedTags].join(' OR ');
}

/**
 * Fetch Mailgun email analytics events.
 */
export async function fetchMailgunEvents({
  config,
  settings,
  tags,
  batchHandler,
  maxEvents,
  begin,
  end,
  events,
  signal,
}: FetchMailgunEventsOptions) {
  const mailgunClient = new MailgunClient({ config, settings });
  const mailgunOptions = {
    limit: PAGE_LIMIT,
    event: events ? events.join(' OR ') : DEFAULT_EVENT_FILTER,
    tags: buildTagsFilter(tags, !events || events.includes('complained')),
    begin: begin ? begin.getTime() / 1000 : undefined,
    end: end ? end.getTime() / 1000 : undefined,
    ascending: 'yes',
  };
  return await mailgunClient.fetchEvents(mailgunOptions, batchHandler, { maxEvents, signal });
}
