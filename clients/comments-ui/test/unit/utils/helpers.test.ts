import * as helpers from '../../../src/utils/helpers';
import moment, { DurationInputObject } from 'moment';
import sinon from 'sinon';
import { buildAnonymousMember, buildComment, buildDeletedMember } from '../../utils/fixtures';

describe('COMMENT_HASH_PREFIX', function () {
  it('exports the correct prefix', function () {
    expect(helpers.COMMENT_HASH_PREFIX).toEqual('ghost-comments-');
  });
});

describe('buildCommentPermalink', function () {
  it('builds a fragment-only permalink so the browser resolves it against the live page URL', function () {
    expect(helpers.buildCommentPermalink('abc123')).toEqual('#ghost-comments-abc123');
  });
});

describe('buildCommentShareUrl', function () {
  it('builds an absolute link to the comment on the current page', function () {
    expect(helpers.buildCommentShareUrl('abc123', 'https://example.com/my-post/')).toEqual(
      'https://example.com/my-post/#ghost-comments-abc123',
    );
  });

  it('replaces an existing hash', function () {
    expect(
      helpers.buildCommentShareUrl('abc123', 'https://example.com/my-post/#ghost-comments-def456'),
    ).toEqual('https://example.com/my-post/#ghost-comments-abc123');
  });

  it('drops the query string so member-specific params are not shared', function () {
    expect(
      helpers.buildCommentShareUrl('abc123', 'https://example.com/my-post/?ref=newsletter&uuid=1'),
    ).toEqual('https://example.com/my-post/#ghost-comments-abc123');
  });
});

describe('buildCommentsRootPermalink', function () {
  it('builds a fragment-only permalink for the comments root', function () {
    expect(helpers.buildCommentsRootPermalink()).toEqual('#ghost-comments');
  });
});

describe('openInSitePage', function () {
  const click = (init: Partial<MouseEvent> = {}) => {
    const link = document.createElement('a');
    link.setAttribute('href', '#ghost-comments-abc123');
    const event = {
      currentTarget: link,
      button: 0,
      metaKey: false,
      ctrlKey: false,
      shiftKey: false,
      altKey: false,
      defaultPrevented: false,
      preventDefault: sinon.spy(),
      ...init,
    };
    helpers.openInSitePage(event as unknown as Parameters<typeof helpers.openInSitePage>[0]);
    return event;
  };

  beforeEach(function () {
    vi.stubGlobal('location', { href: 'https://example.com/my-post/' });
  });

  afterEach(function () {
    vi.unstubAllGlobals();
  });

  it('navigates the site page to the link on a plain click', function () {
    const event = click();

    expect(event.preventDefault.calledOnce).toBe(true);
    expect(window.location.href).toEqual('#ghost-comments-abc123');
  });

  it('leaves a modified click to the browser', function () {
    const event = click({ metaKey: true });

    expect(event.preventDefault.called).toBe(false);
    expect(window.location.href).toEqual('https://example.com/my-post/');
  });
});

describe('parseCommentIdFromHash', function () {
  it('extracts comment ID from valid hash', function () {
    expect(helpers.parseCommentIdFromHash('#ghost-comments-abc123')).toEqual('abc123');
  });

  it('handles uppercase hex characters', function () {
    expect(helpers.parseCommentIdFromHash('#ghost-comments-ABC123DEF')).toEqual('ABC123DEF');
  });

  it('returns null for hash without prefix', function () {
    expect(helpers.parseCommentIdFromHash('#some-other-hash')).toBeNull();
  });

  it('returns null for empty hash', function () {
    expect(helpers.parseCommentIdFromHash('')).toBeNull();
  });

  it('returns null for hash with only prefix', function () {
    expect(helpers.parseCommentIdFromHash('#ghost-comments-')).toBeNull();
  });

  it('returns null for hash with non-hex characters in ID', function () {
    expect(helpers.parseCommentIdFromHash('#ghost-comments-xyz123')).toBeNull();
  });

  it('returns null when prefix is not at start', function () {
    expect(helpers.parseCommentIdFromHash('#other-ghost-comments-abc123')).toBeNull();
  });
});

describe('flattenComments', function () {
  it('flattens comments and replies', function () {
    const comments: any[] = [
      { id: '1', replies: [{ id: '2' }] },
      { id: '3', replies: [] },
    ];
    expect(helpers.flattenComments(comments)).toEqual([
      { id: '1', replies: [{ id: '2' }] },
      { id: '2' },
      { id: '3', replies: [] },
    ]);
  });
});

describe('findCommentById', function () {
  it('finds a top-level comment', function () {
    const comments: any[] = [{ id: '1' }, { id: '2' }, { id: '3' }];
    expect(helpers.findCommentById(comments, '2')).toEqual({ id: '2' });
  });

  it('finds a reply', function () {
    const comments: any[] = [{ id: '1', replies: [{ id: '2' }] }, { id: '3' }];
    expect(helpers.findCommentById(comments, '2')).toEqual({ id: '2' });
  });
});

describe('formatNumber', function () {
  it('adds commas to large numbers', function () {
    expect(helpers.formatNumber(1234567)).toEqual('1,234,567');
  });

  it('handles 0', function () {
    expect(helpers.formatNumber(0)).toEqual('0');
  });

  it('handles undefined', function () {
    expect((helpers.formatNumber as any)()).toEqual('');
  });

  it('handles null', function () {
    expect((helpers.formatNumber as any)(null)).toEqual('');
  });
});

describe('formatRelativeTime', () => {
  let clock: sinon.SinonFakeTimers;

  afterEach(() => {
    clock?.restore();
  });

  const t = (key: string, vars?: Record<string, string | number>) => {
    if (vars) {
      return key.replace('{amount}', vars.amount.toString());
    }
    return key;
  };

  // Node applies runtime TZ changes per process, so this relies on vitest's forks pool.
  function withTz(tz: string, fn: () => void) {
    const originalTz = process.env.TZ;
    process.env.TZ = tz;
    try {
      fn();
    } finally {
      if (originalTz === undefined) {
        delete process.env.TZ;
      } else {
        process.env.TZ = originalTz;
      }
    }
  }

  function testFormatRelativeTime(
    humanDiff: string,
    duration: DurationInputObject,
    expected: string,
    now?: Date,
  ) {
    it(`${humanDiff} = ${expected}`, function () {
      withTz('UTC', () => {
        if (now) {
          clock = sinon.useFakeTimers(now);
        } else {
          clock = sinon.useFakeTimers(new Date('2024-02-15T15:00:00.000Z'));
        }
        const time = moment().subtract(duration);
        expect(helpers.formatRelativeTime(time.toISOString(), t)).toEqual(expected);
      });
    });
  }

  it('handles invalid dates', function () {
    expect(helpers.formatRelativeTime('invalid', t)).toEqual('Just now');
  });

  const testCases: Array<[string, DurationInputObject, string, Date?]> = [
    ['3 seconds ago', { seconds: 3 }, 'Just now'],
    ['30 seconds ago', { seconds: 30 }, 'Just now'],
    ['59 seconds ago', { seconds: 59 }, 'Just now'],
    ['60 seconds ago', { seconds: 60 }, 'One min ago'],
    ['2 minutes ago', { minutes: 2 }, '2 mins ago'],
    ['59 minutes ago', { minutes: 59 }, '59 mins ago'],
    ['60 minutes ago', { minutes: 60 }, 'One hour ago'],
    ['89 minutes ago', { minutes: 89 }, 'One hour ago'], // rounds to nearest hour
    ['90 minutes ago', { minutes: 90 }, '2 hrs ago'], // rounds to nearest hour
    ['3 hours ago', { hours: 3 }, '3 hrs ago'],
    ['14 hours ago', { hours: 14 }, '14 hrs ago'],
    ['1 day ago', { days: 1 }, 'Yesterday'],
    ['yesterday < 1min ago', { seconds: 40 }, 'Just now', new Date('2024-02-15T00:00:10.000Z')],
    ['yesterday < 1hr ago', { minutes: 40 }, '40 mins ago', new Date('2024-02-15T00:00:10.000Z')],
    ['yesterday 1hr ago', { minutes: 60 }, 'One hour ago', new Date('2024-02-15T00:00:10.000Z')],
    [
      'yesterday > 1hr < 2hrs ago',
      { minutes: 65 },
      'One hour ago',
      new Date('2024-02-15T00:00:10.000Z'),
    ],
    ['yesterday > 2hrs ago', { hours: 2 }, 'Yesterday', new Date('2024-02-15T00:00:10.000Z')],
    ['1 month ago', { months: 1 }, '15 Jan'],
    ['1 year ago', { years: 1 }, '15 Feb 2023'],
  ];

  describe('in UTC', function () {
    testCases.forEach(([humanDiff, duration, expected, now]) => {
      testFormatRelativeTime(humanDiff, duration, expected, now);
    });
  });

  const localDayCases: Array<[string, string, string, string]> = [
    ['America/Sao_Paulo', '2026-10-21T01:00:00.000Z', '2026-10-20T22:00:00.000Z', '3 hrs ago'],
    ['Asia/Tokyo', '2026-10-21T14:00:00.000Z', '2026-10-19T16:00:00.000Z', 'Yesterday'],
    ['America/New_York', '2025-03-10T14:00:00.000Z', '2025-03-09T16:00:00.000Z', 'Yesterday'],
  ];

  describe('across local calendar days', function () {
    localDayCases.forEach(([tz, now, date, expected]) => {
      it(`${date} at ${now} in ${tz} = ${expected}`, function () {
        withTz(tz, () => {
          clock = sinon.useFakeTimers(new Date(now));
          expect(helpers.formatRelativeTime(date, t)).toEqual(expected);
        });
      });
    });
  });
});

describe('getMemberNameFromComment', function () {
  function testName(member: any | null, expected: string) {
    const t = (str: string) => str;
    const comment = buildComment();
    comment.member = member;
    const name = helpers.getMemberNameFromComment(comment, t);
    expect(name).to.equal(expected);
  }

  it('handles deleted member', function () {
    testName(buildDeletedMember(), 'Deleted member');
  });

  it('handles anonymous comment', function () {
    testName(buildAnonymousMember(), 'Anonymous');
  });

  it('handles a member with a name', function () {
    testName({ name: 'Test member' }, 'Test member');
  });
});

describe('getMemberInitialsFromComment', function () {
  function testInitials(member: any | null, expected: string) {
    const t = (str: string) => str;
    const comment = buildComment();
    comment.member = member;
    const initials = helpers.getMemberInitialsFromComment(comment, t);
    expect(initials).to.equal(expected);
  }

  it('handles deleted member', function () {
    testInitials(buildDeletedMember(), 'DM');
  });

  it('handles anonymous comment', function () {
    testInitials(buildAnonymousMember(), 'A');
  });

  it('handles a member with a name', function () {
    testInitials({ name: 'Test member' }, 'TM');
  });
});

describe('getCommentInReplyToSnippet', function () {
  function testGetSnippet(comment: { html?: string | null }, expected: string) {
    const snippet = helpers.getCommentInReplyToSnippet(comment);
    expect(snippet).to.equal(expected);
  }

  it('handles comment with missing html', function () {
    testGetSnippet({}, '');
  });

  it('handles comment with null html', function () {
    testGetSnippet({ html: null }, '');
  });

  it('handles comment with blank html', function () {
    testGetSnippet({ html: '' }, '');
  });

  it('converts html to text', function () {
    testGetSnippet({ html: '<p>Test <strong>comment</strong></p>' }, 'Test comment');
  });

  it('converts to a single line', function () {
    testGetSnippet({ html: '<p>Test</p>\n<p>comment</p>' }, 'Test comment');
  });

  it('trims whitespace', function () {
    testGetSnippet(
      { html: '<p>  Test  <br />New line</p>\n<p>New paragraph</p>' },
      'Test New line New paragraph',
    );
  });

  it('strips blockquotes', function () {
    testGetSnippet(
      { html: '<blockquote>Previous comment</blockquote>\n<p>My reply to quote</p>' },
      'My reply to quote',
    );
  });

  it('ignores scripts', function () {
    testGetSnippet({ html: '<script>alert("XSS")</script>\n<p>Test comment</p>' }, 'Test comment');
  });

  it('ignores image alt text', function () {
    testGetSnippet(
      { html: '<img alt="Image alt text" src="image.jpg" />\n<p>Test comment</p>' },
      'Test comment',
    );
  });

  it('limits length to 100 characters', function () {
    const longText = 'a'.repeat(200);
    testGetSnippet({ html: `<p>${longText}</p>` }, longText.substring(0, 100));
  });
});
