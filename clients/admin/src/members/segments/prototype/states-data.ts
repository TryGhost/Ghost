import type { Segment } from '@tryghost/admin-x-framework/api/segments';
import type { FakeHandler } from './fake-api';

// Prototype only: made-up segments and members for the UI states page.

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** A request that never finishes, to show loading. */
const never = () => new Promise<Response>(() => {});

const at = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toISOString();

const segment = (id: string, name: string, filter: string): Segment => ({
  id,
  name,
  slug: id,
  filter,
  created_at: at(40),
  updated_at: at(40),
});

export const VIPS = segment('vips', 'VIPs', 'label:[vip]');
export const EMPTY_SEGMENT = segment('podcast-listeners', 'Podcast listeners', 'label:[podcast]');

/** A few, as most sites start with. */
export const FEW_SEGMENTS: Segment[] = [
  VIPS,
  segment('newsletter-readers', 'Newsletter readers', 'email_open_rate:>30'),
  segment('lapsed', 'Lapsed members', 'last_seen_at:<now-90d'),
  EMPTY_SEGMENT,
];

/** More than the list shows without a search. */
export const MANY_SEGMENTS: Segment[] = [
  ...FEW_SEGMENTS,
  segment('founding', 'Founding members', 'created_at:<2024-01-01'),
  segment('annual', 'Annual plan', 'subscriptions.plan_interval:year'),
  segment('comped', 'Comped members', 'status:comped'),
  segment('event-attendees', 'Event attendees', 'label:[event-2026]'),
  segment('book-club', 'Book club', 'label:[book-club]'),
  segment('high-openers', 'High openers', 'email_open_rate:>70'),
];

const COUNTS: Record<string, number> = {
  [VIPS.filter]: 248,
  [EMPTY_SEGMENT.filter]: 0,
  'email_open_rate:>30': 3_120,
  'last_seen_at:<now-90d': 1_806,
  'created_at:<2024-01-01': 412,
  'subscriptions.plan_interval:year': 538,
  'status:comped': 37,
  'label:[event-2026]': 96,
  'label:[book-club]': 61,
  'email_open_rate:>70': 902,
};

const MEMBERS = [
  ['Maya Okafor', 'maya@example.com', 'free', 2, 1, 0.82],
  ['Leo Brandt', 'leo@example.com', 'free', 3, 0, 0.64],
  ['Priya Raman', 'priya@example.com', 'paid', 5, 2, 0.91],
  ['', 'sam.lee@example.com', 'free', 6, 4, null],
  ['Ava Moreno', 'ava@example.com', 'comped', 8, 3, 0.55],
  ['Jonah Weiss', 'jonah@example.com', 'free', 11, 9, 0.71],
  ['Hana Sato', 'hana@example.com', 'paid', 14, 1, 0.48],
  ['Omar Haddad', 'omar@example.com', 'free', 17, 12, null],
  ['Clara Dumont', 'clara@example.com', 'free', 21, 6, 0.77],
  ['Felix Nyberg', 'felix@example.com', 'paid', 25, 20, 0.6],
  ['Zoe Adeyemi', 'zoe@example.com', 'free', 27, 2, 0.88],
  ['Mateo Silva', 'mateo@example.com', 'free', 29, 15, 0.52],
] as const;

const members = MEMBERS.map(([name, email, status, joined, seen, openRate], index) => ({
  id: `member-${index}`,
  uuid: `member-${index}`,
  name,
  email,
  status,
  created_at: at(joined),
  last_seen_at: at(seen),
  email_open_rate: openRate === null ? null : Math.round(openRate * 100),
  email_count: 24,
  email_opened_count: openRate === null ? 0 : Math.round(24 * openRate),
  labels: [],
  newsletters: [],
  subscriptions: [],
  tiers: [],
}));

const MATCHING_TOTAL = 1_204;

const page = (rows: unknown[], total: number) => ({
  members: rows,
  meta: { pagination: { page: 1, limit: 25, pages: 1, total, next: null, prev: null } },
});

export interface StatesApiOptions {
  segments?: Segment[] | 'loading' | 'error';
  /** What the builder's members preview gets. `error-once` fails until it is retried. */
  members?: 'list' | 'empty' | 'loading' | 'error-once';
  /** What creating a segment gets. */
  create?: 'ok' | 'name-taken';
}

/** Answers the requests the segment UI makes, with the data above. */
export function statesApi({
  segments = FEW_SEGMENTS,
  members: preview = 'list',
  create = 'ok',
}: StatesApiOptions = {}): FakeHandler {
  let failed = false;
  return ({ method, path, params }) => {
    if (path === '/segments/' && method === 'GET') {
      if (segments === 'loading') {
        return never();
      }
      if (segments === 'error') {
        return json({ errors: [{ type: 'InternalServerError', message: 'Prototype' }] }, 500);
      }
      return json({ segments });
    }
    if (path === '/segments/' && method === 'POST') {
      if (create === 'name-taken') {
        return json(
          {
            errors: [
              {
                type: 'ValidationError',
                code: 'SEGMENT_NAME_TAKEN',
                message: 'A segment with this name already exists',
              },
            ],
          },
          422,
        );
      }
      return json({ segments: [segment('new-segment', 'New segment', 'status:free')] }, 201);
    }
    if (path.startsWith('/segments/') && method === 'DELETE') {
      return new Response(null, { status: 204 });
    }
    if (path === '/members/' && method === 'GET') {
      const filter = params.get('filter') ?? '';
      // A count.
      if (params.get('limit') === '1') {
        return json(page([], COUNTS[filter] ?? MATCHING_TOTAL));
      }
      if (preview === 'loading') {
        return never();
      }
      if (preview === 'error-once' && !failed) {
        failed = true;
        return json({ errors: [{ type: 'InternalServerError', message: 'Prototype' }] }, 500);
      }
      if (preview === 'empty') {
        return json(page([], 0));
      }
      const status = /status:(\w+)/.exec(filter)?.[1];
      const rows = status ? members.filter((member) => member.status === status) : members;
      return json(page(rows, status ? Math.round(MATCHING_TOTAL / 3) : MATCHING_TOTAL));
    }
    return undefined;
  };
}
