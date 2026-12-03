import { describe, expect, it } from 'vitest';
import {
  clipName,
  getAudienceBreakdown,
  getAudiencePhrase,
  getScheduledAudience,
  parseAudienceSegments,
  type AudienceLookup,
  type AudienceSegments,
  type AudienceTier,
} from './scheduled-audience';

const WEEKLY = { slug: 'weekly', visibility: 'members' };
const NEWSLETTER_FILTER = 'newsletters.slug:weekly+email_disabled:0';

const tier = (name: string, overrides: Partial<AudienceTier> = {}): AudienceTier => ({
  id: `id-${name.toLowerCase()}`,
  slug: name.toLowerCase().replace(/ /g, '-'),
  name,
  active: true,
  ...overrides,
});

const PAID_TIERS = [tier('Bronze'), tier('Silver'), tier('Gold')];

const MEMBER_SEGMENTS = [
  { slug: 'engaged', name: 'Engaged' },
  { slug: 'lapsed', name: 'Lapsed' },
  { slug: 'new-this-month', name: 'New this month' },
  { slug: 'founding', name: 'Founding members' },
];

const lookup = (overrides: Partial<AudienceLookup> = {}): AudienceLookup => ({
  paidTiers: PAID_TIERS,
  tiersComplete: true,
  memberSegments: MEMBER_SEGMENTS,
  labelNames: [],
  ...overrides,
});

const segments = (overrides: Partial<AudienceSegments> = {}): AudienceSegments => ({
  free: false,
  paid: false,
  tierSlugs: [],
  tierIds: [],
  memberSegmentSlugs: [],
  labelSlugs: [],
  otherCount: 0,
  ...overrides,
});

describe('getScheduledAudience', () => {
  it.each([
    ['all', 'all'],
    ['status:free,status:-free', 'all'],
    ['status:-free,status:free', 'all'],
    // Commas mean "or": free and paid together is everyone, whatever else is picked.
    ['status:free,status:-free,label:vip', 'all'],
    ['status:free,status:-free,tier:gold,label:vip', 'all'],
    ['status:free', 'free'],
    ['status:-free', 'paid'],
    [' status:free ', 'free'],
    [' status:-free ', 'paid'],
  ])('reads %s as %s, with nothing to break down', (segment, kind) => {
    expect(getScheduledAudience(segment, WEEKLY)).toMatchObject({ kind, segments: null });
  });

  it.each([
    'tier:gold',
    'label:vip',
    'status:free,label:vip',
    'status:-free,label:vip',
    'status:free,tier:gold',
    'status:-free,tier:gold',
    'tier:gold,label:vip',
    'product:gold',
    'products:[gold,silver]',
    'status:free,tier:gold,label:vip',
    'segment:engaged',
    'status:-free,segment:engaged,label:vip',
    // A bare tier id, as older posts stored it.
    '6543a1b2c3d4e5f6a7b8c9d0',
  ])('reads %s as specific', (segment) => {
    expect(getScheduledAudience(segment, WEEKLY)?.kind).toBe('specific');
  });

  it('has no audience without a newsletter, or when sending to no one', () => {
    expect(getScheduledAudience('status:free', null)).toBeNull();
    expect(getScheduledAudience('status:free', undefined)).toBeNull();
    expect(getScheduledAudience('none', WEEKLY)).toBeNull();
  });

  // As the editor reads it: no segment means the newsletter's whole audience.
  it('sends a post saved without a segment to the whole newsletter', () => {
    expect(getScheduledAudience(null, WEEKLY)).toEqual({
      kind: 'all',
      countFilter: NEWSLETTER_FILTER,
      segments: null,
    });
    expect(getScheduledAudience('', { slug: 'vip', visibility: 'paid' })).toEqual({
      kind: 'paid',
      countFilter: 'newsletters.slug:vip+email_disabled:0+status:-free',
      segments: null,
    });
  });

  it("counts within the newsletter's subscribers", () => {
    expect(getScheduledAudience('tier:gold,label:vip', WEEKLY)?.countFilter).toBe(
      `${NEWSLETTER_FILTER}+(tier:gold,label:vip)`,
    );
    expect(getScheduledAudience('all', WEEKLY)?.countFilter).toBe(
      `${NEWSLETTER_FILTER}+(status:free,status:-free)`,
    );
  });

  it('turns a bare tier id into a tier id segment', () => {
    expect(getScheduledAudience('6543a1b2c3d4e5f6a7b8c9d0', WEEKLY)?.segments).toEqual(
      segments({ tierIds: ['6543a1b2c3d4e5f6a7b8c9d0'] }),
    );
  });

  it('keeps legacy product segments as tier slugs for the breakdown', () => {
    expect(getScheduledAudience('product:gold', WEEKLY)?.segments).toEqual(
      segments({ tierSlugs: ['gold'] }),
    );
    expect(getScheduledAudience('products:[gold,silver]', WEEKLY)?.segments).toEqual(
      segments({ tierSlugs: ['gold', 'silver'] }),
    );
    expect(getScheduledAudience("product:'gold'", WEEKLY)?.segments).toEqual(
      segments({ tierSlugs: ['gold'] }),
    );
  });
});

describe('getAudiencePhrase', () => {
  it.each([
    ['all', 1240, 'all 1,240 members'],
    ['all', 1, '1 member'],
    ['all', 0, '0 members'],
    ['all', null, 'all members'],
    ['free', 902, '902 free members'],
    ['free', 1, '1 free member'],
    ['free', 0, '0 free members'],
    ['free', null, 'free members'],
    ['paid', 338, '338 paid members'],
    ['paid', undefined, 'paid members'],
    ['specific', 290, '290 specific members'],
    ['specific', 1, '1 specific member'],
    ['specific', 0, '0 specific members'],
    ['specific', null, 'specific members'],
  ] as const)('says %s with %s as "%s"', (kind, count, phrase) => {
    expect(getAudiencePhrase(kind, count)).toBe(phrase);
  });
});

describe('parseAudienceSegments', () => {
  it('reads what the publish flow writes', () => {
    expect(
      parseAudienceSegments(
        'status:free,tier:silver-444,tier:gold-824,tier_id:abc,segment:engaged,label:vip,label:beta-testers',
      ),
    ).toEqual(
      segments({
        free: true,
        tierSlugs: ['silver-444', 'gold-824'],
        tierIds: ['abc'],
        memberSegmentSlugs: ['engaged'],
        labelSlugs: ['vip', 'beta-testers'],
      }),
    );
  });

  it('reads legacy product segments as tiers', () => {
    expect(parseAudienceSegments("products:[gold,silver],product:'bronze'")).toEqual(
      segments({ tierSlugs: ['gold', 'silver', 'bronze'] }),
    );
  });

  it('ignores spaces around a segment', () => {
    expect(parseAudienceSegments(' label:vip , tier:gold ')).toEqual(
      segments({ tierSlugs: ['gold'], labelSlugs: ['vip'] }),
    );
  });

  it('counts each segment once', () => {
    expect(parseAudienceSegments('label:vip,label:vip')).toEqual(segments({ labelSlugs: ['vip'] }));
  });

  it('counts segments it does not recognise instead of keeping them', () => {
    expect(parseAudienceSegments('label:vip,email_disabled:0,label:,some nonsense')).toEqual(
      segments({ labelSlugs: ['vip'], otherCount: 3 }),
    );
  });
});

describe('getAudienceBreakdown', () => {
  it('names a single tier or label', () => {
    expect(getAudienceBreakdown(segments({ tierSlugs: ['gold'] }), lookup())).toEqual([
      'Tier: Gold',
    ]);
    expect(
      getAudienceBreakdown(segments({ labelSlugs: ['vip'] }), lookup({ labelNames: ['VIP'] })),
    ).toEqual(['Label: VIP']);
  });

  it('names a single segment', () => {
    expect(getAudienceBreakdown(segments({ memberSegmentSlugs: ['engaged'] }), lookup())).toEqual([
      'Segment: Engaged',
    ]);
  });

  it('puts segments between tiers and labels, as the publish flow lists them', () => {
    expect(
      getAudienceBreakdown(
        segments({ tierSlugs: ['gold'], memberSegmentSlugs: ['engaged'], labelSlugs: ['vip'] }),
        lookup({ labelNames: ['VIP'] }),
      ),
    ).toEqual(['Tier: Gold', 'Segment: Engaged', 'Label: VIP']);
  });

  it('lists segments in the site order, names three, then counts the rest', () => {
    expect(
      getAudienceBreakdown(segments({ memberSegmentSlugs: ['lapsed', 'engaged'] }), lookup()),
    ).toEqual(['Segments: Engaged, Lapsed']);
    expect(
      getAudienceBreakdown(
        segments({ memberSegmentSlugs: ['founding', 'new-this-month', 'lapsed', 'engaged'] }),
        lookup(),
      ),
    ).toEqual(['Segments: Engaged, Lapsed, New this month and 1 more']);
  });

  it('counts a deleted segment instead of showing its slug', () => {
    expect(
      getAudienceBreakdown(segments({ memberSegmentSlugs: ['engaged', 'gone'] }), lookup()),
    ).toEqual(['Segments: Engaged and 1 more']);
    expect(getAudienceBreakdown(segments({ memberSegmentSlugs: ['gone'] }), lookup())).toEqual([
      '1 segment',
    ]);
  });

  it('counts segments while their names load, or when they could not be loaded', () => {
    expect(
      getAudienceBreakdown(
        segments({ memberSegmentSlugs: ['engaged', 'lapsed'] }),
        lookup({ memberSegments: null }),
      ),
    ).toEqual(['2 segments']);
  });

  it('has no heading, only one line per kind, in a fixed order', () => {
    expect(
      getAudienceBreakdown(
        segments({ free: true, labelSlugs: ['vip'] }),
        lookup({ labelNames: ['VIP'] }),
      ),
    ).toEqual(['Free members', 'Label: VIP']);
    expect(
      getAudienceBreakdown(
        segments({ paid: true, tierSlugs: ['gold'], labelSlugs: ['vip'], otherCount: 1 }),
        lookup({ labelNames: ['VIP'] }),
      ),
    ).toEqual(['Paid members', 'Tier: Gold', 'Label: VIP', '1 other condition']);
  });

  it('lists tiers in the site order, not the order they were picked', () => {
    expect(getAudienceBreakdown(segments({ tierSlugs: ['gold', 'bronze'] }), lookup())).toEqual([
      'Tiers: Bronze, Gold',
    ]);
  });

  it('finds a tier by id as well as by slug', () => {
    expect(getAudienceBreakdown(segments({ tierIds: ['id-silver'] }), lookup())).toEqual([
      'Tier: Silver',
    ]);
  });

  it('says "All paid tiers" when every active paid tier is picked', () => {
    expect(
      getAudienceBreakdown(
        segments({ tierSlugs: ['gold', 'silver', 'bronze'] }),
        lookup({ paidTiers: [...PAID_TIERS, tier('Iron', { active: false })] }),
      ),
    ).toEqual(['All paid tiers']);
  });

  it('lists the tiers when they are not exactly the active paid tiers', () => {
    // An archived tier on top of all the active ones.
    expect(
      getAudienceBreakdown(
        segments({ tierSlugs: ['gold', 'silver', 'bronze', 'iron'] }),
        lookup({ paidTiers: [...PAID_TIERS, tier('Iron', { active: false })] }),
      ),
    ).toEqual(['Tiers: Bronze, Silver, Gold and 1 more']);

    // The only tier on a site with one.
    expect(
      getAudienceBreakdown(
        segments({ tierSlugs: ['gold'] }),
        lookup({ paidTiers: [tier('Gold')] }),
      ),
    ).toEqual(['Tier: Gold']);
  });

  it('does not claim "All paid tiers" when the tiers list may be incomplete', () => {
    expect(
      getAudienceBreakdown(
        segments({ tierSlugs: ['gold', 'silver', 'bronze'] }),
        lookup({ tiersComplete: false }),
      ),
    ).toEqual(['Tiers: Bronze, Silver, Gold']);
  });

  it('names three, then counts the rest', () => {
    expect(
      getAudienceBreakdown(
        segments({ labelSlugs: Array.from({ length: 40 }, (_, index) => `label-${index}`) }),
        lookup({ labelNames: ['Beta testers', 'Press', 'VIP'] }),
      ),
    ).toEqual(['Labels: Beta testers, Press, VIP and 37 more']);
  });

  it('counts a deleted tier or label instead of showing its slug', () => {
    expect(
      getAudienceBreakdown(
        segments({ tierSlugs: ['gold', 'deleted-tier'], labelSlugs: ['vip', 'gone'] }),
        lookup({ labelNames: ['VIP'] }),
      ),
    ).toEqual(['Tiers: Gold and 1 more', 'Labels: VIP and 1 more']);
  });

  it('counts while the names load, or when they could not be loaded', () => {
    expect(
      getAudienceBreakdown(
        segments({ free: true, tierSlugs: ['a', 'b'], labelSlugs: ['c'] }),
        lookup({ paidTiers: null, labelNames: null }),
      ),
    ).toEqual(['Free members', '2 tiers', '1 label']);
  });

  it('counts when none of the slugs match anything', () => {
    expect(
      getAudienceBreakdown(
        segments({ tierSlugs: ['x', 'y'], labelSlugs: ['z'] }),
        lookup({ labelNames: [] }),
      ),
    ).toEqual(['2 tiers', '1 label']);
  });

  it('cuts long names', () => {
    expect(
      getAudienceBreakdown(
        segments({ labelSlugs: ['lisbon'] }),
        lookup({ labelNames: ['Attended the 2025 Ghost Conference in Lisbon'] }),
      ),
    ).toEqual(['Label: Attended the 2025 Ghost…']);
  });

  it('stays at three lines however large the audience', () => {
    const tiers = Array.from({ length: 30 }, (_, index) => tier(`Tier ${index}`));

    expect(
      getAudienceBreakdown(
        segments({
          free: true,
          tierSlugs: tiers.map((item) => item.slug),
          labelSlugs: Array.from({ length: 5000 }, (_, index) => `l${index}`),
        }),
        lookup({ paidTiers: [...tiers, tier('Other')], labelNames: ['A', 'B', 'C'] }),
      ),
    ).toEqual([
      'Free members',
      'Tiers: Tier 0, Tier 1, Tier 2 and 27 more',
      'Labels: A, B, C and 4,997 more',
    ]);
  });
});

describe('clipName', () => {
  it('keeps a name up to the limit', () => {
    expect(clipName('A'.repeat(24))).toBe('A'.repeat(24));
  });

  it('cuts a longer name to the limit, ellipsis included', () => {
    expect(clipName('A'.repeat(25))).toBe(`${'A'.repeat(23)}…`);
  });

  it('does not leave a space before the ellipsis', () => {
    expect(clipName('Attended the 2025 Ghost Conference')).toBe('Attended the 2025 Ghost…');
  });
});
