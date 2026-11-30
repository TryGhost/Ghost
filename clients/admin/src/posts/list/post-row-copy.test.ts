import { describe, expect, it } from 'vitest';
import { newsletter } from '@tryghost/test-data';
import {
  getPostAuthorNames,
  getPostDateField,
  getPostDateTooltip,
  getPostMetaLine,
  getPostMetaParts,
  getPostStatusDetail,
  getPostStatusDetailText,
  getPostStatusLabel,
  type PostStatusDetailOptions,
} from './post-row-copy';
import type { PostListItem } from './hooks/use-posts-list';

/** The hover detail as the row reads it, with the recipient count once it has one. */
function detailText(
  item: PostListItem,
  options: PostStatusDetailOptions,
  recipientCount?: number | null,
): string | null {
  const parts = getPostStatusDetail(item, options);
  return parts && getPostStatusDetailText(parts, recipientCount);
}

// Every string a row renders, as pure functions: the part hand-testing is
// worst at.

const post = (overrides: Partial<PostListItem> = {}): PostListItem => ({
  id: 'p1',
  uuid: 'u1',
  url: 'https://example.com/p1',
  slug: 'p1',
  title: 'A post',
  status: 'published',
  ...overrides,
});

describe('getPostAuthorNames', () => {
  it('joins author names with commas', () => {
    expect(
      getPostAuthorNames(
        post({
          authors: [
            { id: '1', name: 'Ada' },
            { id: '2', name: 'Grace' },
          ],
        }),
      ),
    ).toBe('Ada, Grace');
  });

  // Invited-but-not-yet-named staff have an email and no name.
  it('falls back to the email when an author has no name', () => {
    expect(
      getPostAuthorNames(
        post({
          authors: [{ id: '1', email: 'ada@example.com' }],
        }),
      ),
    ).toBe('ada@example.com');
  });

  it('is empty when there are no authors', () => {
    expect(getPostAuthorNames(post())).toBe('');
    expect(getPostAuthorNames(post({ authors: [] }))).toBe('');
  });
});

describe('getPostDateField', () => {
  // Drafts and scheduled posts have no meaningful published_at, so they
  // show when they were last touched instead.
  it.each([
    ['draft', 'updated_at'],
    ['scheduled', 'updated_at'],
    ['published', 'published_at'],
    ['sent', 'published_at'],
  ] as const)('uses %s -> %s', (status, field) => {
    expect(getPostDateField(post({ status }))).toBe(field);
  });
});

describe('getPostMetaLine', () => {
  it('reads "By <authors>"', () => {
    expect(getPostMetaLine(post({ authors: [{ id: '1', name: 'Ada' }] }))).toEqual({
      byline: 'By Ada',
      primaryTagName: null,
    });
  });

  it('adds the primary tag when there is one', () => {
    expect(
      getPostMetaLine(
        post({
          authors: [{ id: '1', name: 'Ada' }],
          primary_tag: { id: 't1', name: 'News' },
        }),
      ),
    ).toEqual({ byline: 'By Ada', primaryTagName: 'News' });
  });

  it('omits the byline entirely when there are no authors', () => {
    expect(getPostMetaLine(post()).byline).toBeNull();
  });
});

describe('getPostMetaParts', () => {
  // Joined by the row, so a missing piece must drop its separator too -
  // otherwise a post with no authors reads " - 13 Jul 2026".
  it('joins byline, tag and date', () => {
    expect(
      getPostMetaParts(
        post({
          authors: [{ id: '1', name: 'Ada' }],
          primary_tag: { id: 't1', name: 'News' },
          published_at: '2026-07-13T09:00:00.000Z',
        }),
        { timezone: 'UTC', now: new Date('2026-08-04T09:00:00.000Z') },
      ),
    ).toEqual(['By Ada', 'in News', '13 Jul 2026']);
  });

  it('drops the byline and its separator when there are no authors', () => {
    expect(
      getPostMetaParts(
        post({
          published_at: '2026-07-13T09:00:00.000Z',
        }),
        { timezone: 'UTC', now: new Date('2026-08-04T09:00:00.000Z') },
      ),
    ).toEqual(['13 Jul 2026']);
  });

  it('is empty when there is nothing to say', () => {
    expect(getPostMetaParts(post({ status: 'draft' }), { timezone: 'UTC' })).toEqual([]);
  });
});

describe('getPostDateTooltip', () => {
  // The title attribute is prefixed so the date has context.
  it('says "Updated" for a draft', () => {
    expect(
      getPostDateTooltip(
        post({
          status: 'draft',
          updated_at: '2026-07-13T09:00:00.000Z',
        }),
        { timezone: 'UTC', now: new Date('2026-08-04T09:00:00.000Z') },
      ),
    ).toBe('Updated 09:00 (UTC) 13 Jul 2026');
  });

  it('says "Published" for a published post', () => {
    expect(
      getPostDateTooltip(
        post({
          status: 'published',
          published_at: '2026-07-13T09:00:00.000Z',
        }),
        { timezone: 'UTC', now: new Date('2026-08-04T09:00:00.000Z') },
      ),
    ).toContain('Published ');
  });

  it('is undefined with no date', () => {
    expect(getPostDateTooltip(post({ status: 'draft' }), { timezone: 'UTC' })).toBeUndefined();
  });
});

describe('getPostStatusLabel', () => {
  it.each([
    ['draft', 'Draft'],
    ['scheduled', 'Scheduled'],
    ['published', 'Published'],
    ['sent', 'Sent'],
  ] as const)('labels %s as "%s"', (status, label) => {
    expect(getPostStatusLabel(post({ status }))).toBe(label);
  });

  it('reports a failed newsletter on a published post', () => {
    expect(
      getPostStatusLabel(
        post({
          status: 'published',
          email: { status: 'failed', email_count: 10, opened_count: 0 },
        }),
      ),
    ).toBe('Published but failed to send newsletter');
  });

  // An email-only post that failed doesn't say "Sent" at all.
  it('reports a failed newsletter on an email-only post', () => {
    expect(
      getPostStatusLabel(
        post({
          status: 'sent',
          email: { status: 'failed', email_count: 10, opened_count: 0 },
        }),
      ),
    ).toBe('Failed to send newsletter');
  });

  it.each([
    ['published', 'Published'],
    ['sent', 'Sent'],
  ] as const)('ignores stale failed-email data on a %s page', (status, label) => {
    expect(
      getPostStatusLabel(
        post({
          status,
          email: { status: 'failed', email_count: 10, opened_count: 0 },
        }),
        'pages',
      ),
    ).toBe(label);
  });

  it('notes that a published post was also emailed', () => {
    expect(
      getPostStatusLabel(
        post({
          status: 'published',
          email: { status: 'submitted', email_count: 10, opened_count: 0 },
        }),
      ),
    ).toBe('Published and sent');
  });
});

describe('getPostStatusDetail', () => {
  const timezone = 'UTC';

  it('has no detail for a draft', () => {
    expect(detailText(post({ status: 'draft' }), { timezone })).toBeNull();
  });

  // Revealed on hover.
  it('names the recipient count for a post that was emailed', () => {
    expect(
      detailText(
        post({
          status: 'published',
          email: { status: 'submitted', email_count: 1200, opened_count: 0 },
        }),
        { timezone },
      ),
    ).toBe('to 1,200 members');
  });

  it('uses the singular for a single recipient', () => {
    expect(
      detailText(
        post({
          status: 'sent',
          email: { status: 'submitted', email_count: 1, opened_count: 0 },
        }),
        { timezone },
      ),
    ).toBe('to 1 member');
  });

  it('names the newsletter an emailed post went out as', () => {
    expect(
      detailText(
        post({
          status: 'published',
          newsletter: newsletter({ id: 'n1', name: 'Weekly Digest' }),
          email: { status: 'submitted', email_count: 1200, opened_count: 0 },
        }),
        { timezone },
      ),
    ).toBe('to 1,200 members of Weekly Digest');
  });

  it('has no detail for a published post that was never emailed', () => {
    expect(detailText(post({ status: 'published' }), { timezone })).toBeNull();
  });

  it('has no detail for a post whose newsletter failed', () => {
    expect(
      detailText(
        post({
          status: 'published',
          email: { status: 'failed', email_count: 10, opened_count: 0 },
        }),
        { timezone },
      ),
    ).toBeNull();
  });

  describe('scheduled posts', () => {
    const publishedAt = '2026-08-05T09:00:00.000Z';
    // A week out, so the time reads as a date rather than "tomorrow".
    const weekBefore = { timezone, now: new Date('2026-07-29T09:00:00.000Z') };
    const weekly = newsletter({ id: 'n1', name: 'Weekly', slug: 'weekly', visibility: 'members' });
    const scheduled = (overrides: Partial<PostListItem> = {}) =>
      post({ status: 'scheduled', published_at: publishedAt, newsletter: weekly, ...overrides });

    it('says when it will be published', () => {
      const detail = detailText(post({ status: 'scheduled', published_at: publishedAt }), {
        timezone,
        now: new Date('2026-08-04T09:00:00.000Z'),
      });

      expect(detail).toBe('to be published at 09:00 (UTC) tomorrow');
    });

    it('reads in full with a count', () => {
      expect(detailText(scheduled({ email_segment: 'tier:gold,label:vip' }), weekBefore, 290)).toBe(
        'to be published and sent to 290 specific members of Weekly at 09:00 (UTC) on 05 Aug 2026',
      );
    });

    it('leaves the number out until it is counted', () => {
      expect(
        detailText(scheduled({ email_segment: 'tier:gold,label:vip' }), weekBefore, null),
      ).toBe(
        'to be published and sent to specific members of Weekly at 09:00 (UTC) on 05 Aug 2026',
      );
    });

    it.each([
      ['all', 1240, 'all 1,240 members'],
      ['status:free,status:-free', 1240, 'all 1,240 members'],
      ['status:free', 902, '902 free members'],
      ['status:-free', 338, '338 paid members'],
      ['status:free,status:-free,label:vip', 1240, 'all 1,240 members'],
      ['status:free,label:vip', 951, '951 specific members'],
      ['status:-free,label:vip', 360, '360 specific members'],
      ['tier:silver-444,tier:gold-824,tier:bronze-687', 290, '290 specific members'],
      ['label:vip', 1, '1 specific member'],
    ])('describes %s to %s members as "%s"', (segment, count, phrase) => {
      expect(detailText(scheduled({ email_segment: segment }), weekBefore, count)).toBe(
        `to be published and sent to ${phrase} of Weekly at 09:00 (UTC) on 05 Aug 2026`,
      );
    });

    // The bug this replaced printed the raw filter.
    it('never prints a filter or slug', () => {
      const detail = detailText(
        scheduled({
          email_segment: 'tier:silver-444,tier:gold-824,label:vip,tier_id:6543a1b2c3d4e5f6a7b8c9d0',
        }),
        weekBefore,
      );

      expect(detail).not.toMatch(/tier|label|silver|gold|vip/i);
    });

    // Email-only posts are never "published".
    it('says "to be sent" for an email-only post', () => {
      expect(
        detailText(scheduled({ email_only: true, email_segment: 'all' }), weekBefore, 1240),
      ).toBe('to be sent to all 1,240 members of Weekly at 09:00 (UTC) on 05 Aug 2026');
    });

    it('names no audience for a post that is only published', () => {
      expect(
        detailText(scheduled({ newsletter: null, email_segment: 'status:free' }), weekBefore),
      ).toBe('to be published at 09:00 (UTC) on 05 Aug 2026');
    });

    it('names no audience when the segment sends to no one', () => {
      expect(detailText(scheduled({ email_segment: 'none' }), weekBefore)).toBe(
        'to be published and sent at 09:00 (UTC) on 05 Aug 2026',
      );
    });

    it('drops the time when there is no publish date', () => {
      expect(
        detailText(
          scheduled({ published_at: null, email_segment: 'status:-free' }),
          weekBefore,
          12,
        ),
      ).toBe('to be published and sent to 12 paid members of Weekly');
    });

    it('keeps the audience structured, with segments only when specific', () => {
      const audience = (segment: string) =>
        getPostStatusDetail(scheduled({ email_segment: segment }), weekBefore)?.find(
          (part) => part.kind === 'audience',
        );

      expect(audience('status:free')).toEqual({
        kind: 'audience',
        audience: {
          kind: 'free',
          countFilter: 'newsletters.slug:weekly+email_disabled:0+(status:free)',
          segments: null,
        },
      });
      expect(audience('tier:gold,label:vip')).toMatchObject({
        kind: 'audience',
        audience: {
          kind: 'specific',
          countFilter: 'newsletters.slug:weekly+email_disabled:0+(tier:gold,label:vip)',
          segments: { tierSlugs: ['gold'], labelSlugs: ['vip'] },
        },
      });
    });
  });
});
