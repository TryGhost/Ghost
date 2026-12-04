import { act, renderHook } from '@testing-library/react';
import * as Sentry from '@sentry/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  LeaseTelemetry,
  OPENED_SAMPLE_RATE,
  UNSUPPORTED_SAMPLE_RATE,
  type DocumentFacts,
  type LeaseSnapshot,
  type LeaseState,
  leaseState,
  useLeaseTelemetry,
  useLeaseTelemetrySnapshot,
} from './lease-telemetry';

vi.mock('@sentry/react', () => ({
  addBreadcrumb: vi.fn(),
  captureMessage: vi.fn(),
  setContext: vi.fn(),
  setTags: vi.fn(),
}));
vi.mock('@tryghost/admin-x-framework/api/presence', () => ({ presenceTabId: () => 'this-tab' }));

const ME = 'm'.repeat(24);
const OTHER = 'o'.repeat(24);

const snapshot = (state: LeaseState, overrides: Partial<LeaseSnapshot> = {}): LeaseSnapshot => ({
  state,
  polling: true,
  heard: false,
  lost: false,
  dirty: false,
  others: 0,
  ...overrides,
});

/** What the document is in every report below: a published post unsaved for four minutes. */
const FACTS: DocumentFacts = { unsavedMs: 240_000, postStatus: 'published' };

/** A telemetry on a clock the test moves: sampled for a missing endpoint, not for opens, unless told. */
function telemetry({ enabled = true, random = 0.05 } = {}) {
  let time = 1_000;
  const subject = new LeaseTelemetry(enabled, { now: () => time, random: () => random });
  subject.measureWith(
    () => ({ before: 0, after: null }),
    () => FACTS,
  );
  return {
    subject,
    advance: (ms: number) => {
      time += ms;
    },
  };
}

const noLengths = () => ({ before: 0, after: null });
const messages = () => vi.mocked(Sentry.captureMessage).mock.calls;
const messageNamed = (name: string) => messages().filter(([message]) => message === name);
/** The one message sent with this text, as its capture context. */
function onlyMessage(name: string) {
  const sent = messageNamed(name);
  expect(sent).toHaveLength(1);
  return sent[0][1];
}

describe('leaseState', () => {
  it('names the lease as this tab lives it', () => {
    const mine = { userId: ME, mine: true };
    expect(leaseState(false, mine, { locked: false })).toBe('off');
    expect(leaseState(true, null, { locked: false })).toBe('none');
    expect(leaseState(true, 'free', { locked: false })).toBe('free');
    expect(leaseState(true, 'pending', { locked: false })).toBe('pending');
    expect(leaseState(true, mine, { locked: false })).toBe('mine');
    expect(leaseState(true, 'pending', { locked: true, reason: 'pending' })).toBe('pending');
    expect(leaseState(true, mine, { locked: true, reason: 'taking' })).toBe('taking');
    expect(leaseState(true, mine, { locked: true, reason: 'outdated' })).toBe('outdated');
    const held = { locked: true, reason: 'held', lost: false, raced: false } as const;
    expect(leaseState(true, mine, { ...held, userId: ME, ownTab: true })).toBe('own_tab');
    expect(leaseState(true, mine, { ...held, userId: OTHER, ownTab: false })).toBe('other');
  });
});

describe('LeaseTelemetry', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('tags the scope with the flag, polling and state, and leaves a breadcrumb per change only', () => {
    const { subject, advance } = telemetry();
    subject.update(snapshot('pending'));
    expect(Sentry.setTags).toHaveBeenLastCalledWith({
      editor_lease: 'on',
      presence_polling: 'on',
      lease_state: 'pending',
      others_present: '0',
    });
    expect(Sentry.addBreadcrumb).not.toHaveBeenCalled();

    advance(300);
    subject.update(snapshot('free', { dirty: true }));
    subject.update(snapshot('free', { dirty: false }));
    expect(Sentry.addBreadcrumb).toHaveBeenCalledExactlyOnceWith({
      category: 'editor.lease',
      message: 'pending → free',
      data: { from: 'pending', to: 'free', ms_in_from: 300 },
    });
    expect(Sentry.setTags).toHaveBeenLastCalledWith(
      expect.objectContaining({ lease_state: 'free' }),
    );
    expect(messages()).toEqual([]);
  });

  it('keeps the presence_polling tag on the live flag', () => {
    const { subject } = telemetry();
    subject.update(snapshot('mine'));
    subject.update(snapshot('mine', { polling: false }));
    expect(Sentry.setTags).toHaveBeenLastCalledWith({
      editor_lease: 'on',
      presence_polling: 'off',
      lease_state: 'mine',
    });
  });

  it('tags how many others are present, in both arms, and keeps the count in the context', () => {
    const { subject } = telemetry({ enabled: false });
    subject.update(snapshot('off'));
    subject.update(snapshot('off', { others: 1 }));
    expect(Sentry.setTags).toHaveBeenLastCalledWith(
      expect.objectContaining({ others_present: '1' }),
    );
    subject.update(snapshot('off', { others: 5 }));
    expect(Sentry.setTags).toHaveBeenLastCalledWith(
      expect.objectContaining({ others_present: '2+' }),
    );
  });

  it('only tags the scope while the flag is off', () => {
    const { subject } = telemetry({ enabled: false });
    subject.update(snapshot('off'));
    subject.polled(200);
    expect(Sentry.setTags).toHaveBeenLastCalledWith({
      editor_lease: 'off',
      presence_polling: 'on',
      lease_state: 'off',
      others_present: '0',
    });
    expect(Sentry.setContext).not.toHaveBeenCalled();
    expect(subject.saveFailureTags()).toEqual({
      editor_lease: 'off',
      presence_polling: 'on',
      lease_state: 'off',
      others_present: '0',
    });
  });

  it('keeps a context of counts and the last poll, with no content', () => {
    const { subject, advance } = telemetry();
    subject.update(snapshot('mine', { others: 2 }));
    subject.polled(200);
    advance(4_000);
    subject.polled(503);
    subject.polled(0);
    subject.polled(204);
    subject.polled(503);
    expect(Sentry.setContext).toHaveBeenLastCalledWith('lease', {
      takeovers: 0,
      losses: 0,
      race_reverts: 0,
      reload_discards: 0,
      outdated: 0,
      fail_opens: 0,
      unsaved_locks: 0,
      last_poll_status: 503,
      ms_since_last_answer: 0,
      consecutive_failures: 1,
      presence_others: 2,
      tab: 'this-tab',
    });
  });

  it('reports a lease taken from this tab once, with whether it had unsaved work', () => {
    const { subject } = telemetry();
    subject.update(snapshot('mine', { dirty: true }));
    subject.update(snapshot('other', { lost: true, dirty: true }));
    subject.update(snapshot('other', { lost: true, dirty: false }));
    // Sent once the draft save the loss sends has settled, with what became of it.
    expect(messageNamed('Editor lease taken over')).toHaveLength(0);
    subject.flushed({ kind: 'dropped', reason: 'not-draft' }, 0);
    expect(onlyMessage('Editor lease taken over')).toEqual({
      level: 'info',
      tags: {
        // As the tab was when it lost the lease, not when its flush settled.
        lease_state: 'mine',
        lease_event: 'lost',
        own_tab: false,
        dirty: true,
        post_status: 'published',
        dirty_age: '1-10min',
        flush_outcome: 'not-draft',
        counted: true,
      },
      contexts: { lease: expect.objectContaining({ losses: 1 }) as unknown },
    });
    expect(
      (vi.mocked(Sentry.captureMessage).mock.calls[0][1] as { contexts: object }).contexts,
    ).toEqual({ lease: expect.any(Object) as unknown });
    expect(subject.saveFailureTags()).toMatchObject({
      lease_state: 'other',
      lease_lost_before_save: true,
    });
  });

  it('reports a loss once, though a pause shows it again, and again after editing again', () => {
    const { subject } = telemetry();
    subject.update(snapshot('mine'));
    subject.update(snapshot('own_tab', { lost: true }));
    subject.update(snapshot('pending'));
    subject.update(snapshot('own_tab', { lost: true }));
    subject.flushed({ kind: 'dropped', reason: 'clean' }, 0);
    expect(onlyMessage('Editor lease taken over')).toMatchObject({
      tags: { lease_event: 'lost', own_tab: true, flush_outcome: 'clean' },
    });
    subject.update(snapshot('mine'));
    subject.update(snapshot('other', { lost: true }));
    subject.flushed({ kind: 'dropped', reason: 'clean' }, 0);
    expect(messageNamed('Editor lease taken over')).toHaveLength(2);
  });

  it('leaves the age out of a loss with nothing unsaved', () => {
    const { subject } = telemetry();
    subject.measureWith(noLengths, () => ({ unsavedMs: null, postStatus: 'draft' }));
    subject.update(snapshot('mine'));
    subject.update(snapshot('other', { lost: true }));
    subject.flushed({ kind: 'dropped', reason: 'clean' }, 0);
    expect(onlyMessage('Editor lease taken over')).toEqual({
      level: 'info',
      tags: {
        lease_state: 'mine',
        lease_event: 'lost',
        own_tab: false,
        dirty: false,
        post_status: 'draft',
        flush_outcome: 'clean',
        counted: true,
      },
      contexts: { lease: expect.objectContaining({ losses: 1 }) as unknown },
    });
  });

  it('reports a loss with the counts as they were when it happened', () => {
    const { subject } = telemetry();
    subject.update(snapshot('mine', { dirty: true }));
    subject.update(snapshot('other', { lost: true, dirty: true }));
    subject.failedOpen('stale');
    subject.flushed({ kind: 'dropped', reason: 'not-draft' }, 0);
    const sent = onlyMessage('Editor lease taken over') as { contexts: { lease: object } };
    expect(sent.contexts.lease).toMatchObject({ losses: 1, fail_opens: 0 });
  });

  it('gives each loss its own flush, however late the earlier one settles', () => {
    const { subject } = telemetry();
    subject.update(snapshot('mine', { dirty: true }));
    const first = subject.flushStarted();
    subject.update(snapshot('other', { lost: true, dirty: true }));
    subject.update(snapshot('mine', { dirty: true }));
    const second = subject.flushStarted();
    subject.update(snapshot('other', { lost: true, dirty: true }));

    subject.flushed({ kind: 'dropped', reason: 'conflict' }, first);
    expect(messageNamed('Editor lease taken over')).toHaveLength(1);
    subject.flushed({ kind: 'dropped', reason: 'not-draft' }, second);
    expect(
      messageNamed('Editor lease taken over').map(([, sent]) => (sent as { tags: object }).tags),
    ).toEqual([
      expect.objectContaining({ flush_outcome: 'unsettled' }),
      expect.objectContaining({ flush_outcome: 'not-draft' }),
    ]);
  });

  it('gives a flush with no loss waiting to no later loss', () => {
    const { subject } = telemetry();
    subject.update(snapshot('mine', { dirty: true }));
    subject.flushed({ kind: 'dropped', reason: 'conflict' }, 0);
    subject.update(snapshot('other', { lost: true, dirty: true }));
    expect(messageNamed('Editor lease taken over')).toHaveLength(0);
    subject.flushed({ kind: 'dropped', reason: 'not-draft' }, 0);
    expect(onlyMessage('Editor lease taken over')).toMatchObject({
      tags: { lease_event: 'lost', flush_outcome: 'not-draft' },
    });
  });

  it('sends a loss still waiting on its flush when the next loss comes', () => {
    const { subject } = telemetry();
    subject.update(snapshot('mine', { dirty: true }));
    subject.update(snapshot('other', { lost: true, dirty: true }));
    subject.update(snapshot('mine', { dirty: true }));
    subject.update(snapshot('other', { lost: true, dirty: true }));
    expect(onlyMessage('Editor lease taken over')).toMatchObject({
      tags: { lease_event: 'lost', flush_outcome: 'unsettled' },
    });
    subject.flushed({ kind: 'dropped', reason: 'not-draft' }, 0);
    expect(messageNamed('Editor lease taken over')).toHaveLength(2);
  });

  it('ignores a flush that settles after the editor closed', () => {
    const { subject } = telemetry();
    subject.update(snapshot('mine', { dirty: true }));
    subject.update(snapshot('other', { lost: true, dirty: true }));
    subject.dispose();
    subject.flushed({ kind: 'dropped', reason: 'not-draft' }, 0);
    expect(onlyMessage('Editor lease taken over')).toMatchObject({
      tags: { flush_outcome: 'unsettled' },
    });
  });

  it.each(['dispose', 'pageHidden', 'pageBackgrounded'] as const)(
    'reports a loss whose flush has not settled when the editor goes (%s)',
    (end) => {
      const { subject } = telemetry();
      subject.update(snapshot('mine', { dirty: true }));
      subject.update(snapshot('other', { lost: true, dirty: true }));
      subject[end]();
      expect(onlyMessage('Editor lease taken over')).toMatchObject({
        tags: { lease_event: 'lost', flush_outcome: 'unsettled' },
      });
      subject.flushed({ kind: 'saved' } as never, 0);
      expect(messageNamed('Editor lease taken over')).toHaveLength(1);
    },
  );

  it('says a save failed without a lost lease while the tab keeps it', () => {
    const { subject } = telemetry();
    subject.update(snapshot('mine'));
    expect(subject.saveFailureTags()).toMatchObject({ lease_lost_before_save: false });
  });

  it('reports a takeover once it opens, with the wait and whether the other tab heard', () => {
    const { subject, advance } = telemetry();
    subject.update(snapshot('own_tab'));
    subject.update(snapshot('taking'));
    advance(3_200);
    subject.update(snapshot('mine', { heard: true }));
    expect(onlyMessage('Editor lease taken over')).toEqual({
      level: 'info',
      tags: {
        lease_event: 'took',
        own_tab: true,
        heard: true,
        took_result: 'mine',
        counted: true,
      },
      contexts: {
        lease: expect.objectContaining({ takeovers: 1 }) as unknown,
        lease_takeover: { wait_ms: 3_200 },
      },
    });
  });

  it('says a takeover opened onto an outdated copy', () => {
    const { subject } = telemetry();
    subject.update(snapshot('other'));
    subject.update(snapshot('taking'));
    subject.update(snapshot('outdated', { dirty: true }));
    expect(onlyMessage('Editor lease taken over')).toMatchObject({
      tags: { lease_event: 'took', took_result: 'outdated' },
    });
  });

  it('does not report a takeover that someone else took over in turn', () => {
    const { subject } = telemetry();
    subject.update(snapshot('other'));
    subject.update(snapshot('taking'));
    subject.update(snapshot('other'));
    expect(messages()).toEqual([]);
  });

  it('reports keys refused across one lock, once, when the lock ends', () => {
    const { subject, advance } = telemetry();
    subject.update(snapshot('mine'));
    subject.refusedKey();
    subject.update(snapshot('pending'));
    subject.refusedKey();
    advance(1_000);
    subject.update(snapshot('other'));
    subject.refusedKey();
    subject.refusedKey();
    advance(2_000);
    subject.update(snapshot('free'));
    expect(onlyMessage('Editor refused typing while locked')).toEqual({
      level: 'warning',
      tags: { lock_reason: 'pending', counted: true },
      contexts: {
        lease: expect.any(Object) as unknown,
        lease_refused: { keys: 3, lock_ms: 3_000 },
      },
    });
  });

  it('counts locks over an older copy', () => {
    const { subject } = telemetry();
    subject.update(snapshot('mine'));
    subject.update(snapshot('outdated'));
    expect(Sentry.setContext).toHaveBeenLastCalledWith(
      'lease',
      expect.objectContaining({ outdated: 1 }),
    );
  });

  it('reports a lock still refusing keys when the page goes away', () => {
    const { subject } = telemetry();
    subject.update(snapshot('pending'));
    subject.refusedKey();
    subject.pageHidden();
    subject.pageHidden();
    expect(onlyMessage('Editor refused typing while locked')).toMatchObject({
      tags: { lock_reason: 'pending' },
    });
  });

  it('says nothing of a lock nobody typed into', () => {
    const { subject } = telemetry();
    subject.update(snapshot('other'));
    subject.update(snapshot('free'));
    expect(messages()).toEqual([]);
  });

  it('reports a lock still refusing keys when the editor closes, and clears the scope', () => {
    const { subject } = telemetry();
    subject.update(snapshot('outdated'));
    subject.refusedKey();
    subject.dispose();
    expect(messageNamed('Editor refused typing while locked')).toHaveLength(1);
    expect(Sentry.setTags).toHaveBeenLastCalledWith({
      editor_lease: undefined,
      presence_polling: undefined,
      lease_state: undefined,
      others_present: undefined,
    });
    expect(Sentry.setContext).toHaveBeenLastCalledWith('lease', null);
  });

  it('reports typing a lost race discarded, by length and age only', () => {
    const { subject } = telemetry();
    subject.update(snapshot('free', { dirty: true }));
    subject.discardingTyping('race_revert', 1_500, { before: 120, after: 80 })(true);
    expect(onlyMessage('Editor lease discarded typing')).toEqual({
      level: 'warning',
      tags: {
        lease_event: 'race_revert',
        dirty_age: 'under-2s',
        discard_size: '20-200',
        counted: true,
      },
      contexts: {
        lease: expect.objectContaining({ race_reverts: 1 }) as unknown,
        lease_discard: { chars_before: 120, chars_after: 80, dirty_ms: 1_500 },
      },
    });
  });

  it.each([
    [5_000, 130, 120, '2-10s', 'under-20'],
    [10_001, 400, 120, '10-60s', '200-2000'],
    [90_000, 2_500, 100, '1-10min', 'over-2000'],
  ])('buckets typing %ims old from %i to %i characters', (dirtyMs, before, after, age, size) => {
    const { subject } = telemetry();
    subject.update(snapshot('free'));
    subject.discardingTyping('race_revert', dirtyMs, { before, after })(true);
    expect(onlyMessage('Editor lease discarded typing')).toMatchObject({
      tags: { dirty_age: age, discard_size: size },
    });
  });

  it('reports nothing for a revert that could not run, which falls back to a reload', () => {
    const { subject } = telemetry();
    subject.update(snapshot('free', { dirty: true }));
    subject.discardingTyping('race_revert', 1_500, { before: 120, after: 80 })(false);
    expect(messages()).toEqual([]);
  });

  it('leaves the size out when it cannot tell what is put back', () => {
    const { subject } = telemetry();
    subject.update(snapshot('free'));
    subject.discardingTyping('race_revert', 500, { before: 40, after: null })(true);
    const sent = onlyMessage('Editor lease discarded typing') as { tags: object };
    expect(sent.tags).not.toHaveProperty('discard_size');
  });

  it('reports failing open once per reason per editor open, with what the tab was doing', () => {
    const { subject } = telemetry();
    subject.update(snapshot('other'));
    subject.failedOpen('unsupported');
    subject.failedOpen('unsupported');
    expect(onlyMessage('Editor lease failed open')).toEqual({
      level: 'warning',
      tags: {
        lease_fail_open: 'unsupported',
        was_holding: false,
        was_locked: true,
        last_poll_status: 'none',
        consecutive_failures: '0',
        page_hidden: false,
        sample_rate: UNSUPPORTED_SAMPLE_RATE,
        counted: true,
      },
      contexts: { lease: expect.objectContaining({ fail_opens: 1 }) as unknown },
    });
    subject.failedOpen('stale');
    subject.failedOpen('stale');
    expect(messageNamed('Editor lease failed open').map(([, sent]) => sent)).toEqual([
      expect.anything(),
      expect.objectContaining({
        tags: expect.objectContaining({ lease_fail_open: 'stale', sample_rate: 1 }) as unknown,
      }),
    ]);
    expect(Sentry.setContext).toHaveBeenLastCalledWith(
      'lease',
      expect.objectContaining({ fail_opens: 4 }),
    );
  });

  it('says whether the tab was holding the lease when it failed open', () => {
    const { subject } = telemetry();
    subject.update(snapshot('mine'));
    subject.failedOpen('stale');
    expect(onlyMessage('Editor lease failed open')).toMatchObject({
      tags: { was_holding: true, was_locked: false },
    });
  });

  it.each(['first_answer', 'stale', 'lease_field_422'] as const)(
    'reports failing open for %s in every editor open',
    (reason) => {
      const { subject } = telemetry({ random: 0.99 });
      subject.update(snapshot('mine'));
      subject.failedOpen(reason);
      expect(onlyMessage('Editor lease failed open')).toEqual({
        level: 'warning',
        tags: {
          lease_fail_open: reason,
          was_holding: true,
          was_locked: false,
          last_poll_status: 'none',
          consecutive_failures: '0',
          page_hidden: false,
          sample_rate: 1,
          counted: true,
        },
        contexts: { lease: expect.any(Object) as unknown },
      });
    },
  );

  it.each([
    [[], 'none', '0'],
    [[0], '0', '1'],
    [[200, 429, 429], '429', '2-4'],
    [[503, 503, 503, 503, 503], '5xx', '5+'],
    [[404], '404', '1'],
    [[418], 'other', '1'],
  ])(
    'tags a fail-open after polls %j with the last answer and the failures since',
    (polls, last, failures) => {
      const { subject } = telemetry();
      subject.update(snapshot('mine'));
      for (const status of polls) {
        subject.polled(status);
      }
      subject.failedOpen('stale');
      expect(onlyMessage('Editor lease failed open')).toMatchObject({
        tags: { last_poll_status: last, consecutive_failures: failures },
      });
    },
  );

  it('says a fail-open came while the page was hidden', () => {
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    const { subject } = telemetry();
    try {
      subject.update(snapshot('pending'));
      subject.failedOpen('first_answer');
      expect(onlyMessage('Editor lease failed open')).toMatchObject({
        tags: { page_hidden: true, last_poll_status: 'none' },
      });
    } finally {
      visibility.mockRestore();
    }
  });

  it('only counts a missing endpoint in an editor open outside its sample', () => {
    const { subject } = telemetry({ random: UNSUPPORTED_SAMPLE_RATE });
    subject.update(snapshot('mine'));
    subject.failedOpen('unsupported');
    expect(messages()).toEqual([]);
    expect(Sentry.setContext).toHaveBeenLastCalledWith(
      'lease',
      expect.objectContaining({ fail_opens: 1 }),
    );
  });

  it('sends nothing for polls, however many', () => {
    const { subject } = telemetry();
    subject.update(snapshot('mine'));
    for (const status of [200, 200, 503, 0, 200, 404]) {
      subject.polled(status);
    }
    expect(messages()).toEqual([]);
  });

  it.each([true, false])('reports a sampled editor open with the lease %s', (enabled) => {
    const { subject } = telemetry({ enabled, random: OPENED_SAMPLE_RATE / 2 });
    subject.update(snapshot(enabled ? 'pending' : 'off'));
    subject.update(snapshot(enabled ? 'free' : 'off', { others: 1 }));
    expect(onlyMessage('Editor opened')).toEqual({
      level: 'info',
      tags: { sample_rate: OPENED_SAMPLE_RATE, counted: true },
      contexts: {},
    });
  });

  it('reports no open outside the sample', () => {
    const { subject } = telemetry({ random: OPENED_SAMPLE_RATE });
    subject.update(snapshot('pending'));
    expect(messages()).toEqual([]);
  });

  it('sends no lease report with the lease off', () => {
    const { subject } = telemetry({ enabled: false, random: 0.05 });
    subject.update(snapshot('off'));
    subject.failedOpen('stale');
    subject.failedOpen('unsupported');
    subject.discardingTyping('race_revert', 500, { before: 40, after: 10 })(true);
    subject.reloadDiscarded({ before: 40, after: 10 });
    subject.update(snapshot('outdated', { lost: true, dirty: true }));
    expect(messages()).toEqual([]);
  });

  it('sends and publishes nothing once disposed, until attached again', () => {
    const { subject } = telemetry();
    subject.update(snapshot('mine'));
    subject.dispose();
    vi.clearAllMocks();
    subject.polled(200);
    subject.failedOpen('stale');
    subject.update(snapshot('other', { lost: true }));
    subject.discardingTyping('race_revert', 500, { before: 40, after: 10 })(true);
    subject.reloadDiscarded({ before: 40, after: 10 });
    expect(messages()).toEqual([]);
    expect(Sentry.setContext).not.toHaveBeenCalled();
    expect(Sentry.setTags).not.toHaveBeenCalled();

    subject.attach();
    subject.failedOpen('stale');
    expect(messageNamed('Editor lease failed open')).toHaveLength(1);
  });

  it.each([
    ['mine', 'claim_behind'],
    ['pending', 'catch_up'],
    ['taking', 'catch_up'],
  ] as const)('reports an outdated lock reached from %s as %s, once', (from, event) => {
    const { subject } = telemetry();
    subject.measureWith(
      () => ({ before: 260, after: 30 }),
      () => FACTS,
    );
    subject.update(snapshot(from));
    subject.update(snapshot('outdated', { dirty: true }));
    subject.update(snapshot('outdated', { dirty: true, others: 1 }));
    expect(onlyMessage('Editor lease outdated')).toEqual({
      level: 'warning',
      tags: {
        lease_event: event,
        discard_size: '200-2000',
        post_status: 'published',
        dirty_age: '1-10min',
        counted: true,
      },
      contexts: { lease: expect.objectContaining({ outdated: 1 }) as unknown },
    });
  });

  it.each(['lapse', 'recheck'] as const)(
    'reports an outdated lock found by %s as such, even from an editing tab',
    (outdatedBy) => {
      const { subject } = telemetry();
      subject.update(snapshot('mine'));
      subject.update(snapshot('outdated', { dirty: true, outdatedBy }));
      expect(onlyMessage('Editor lease outdated')).toMatchObject({
        tags: { lease_event: outdatedBy },
      });
    },
  );

  it('reads rate-limited polls as failures, in the context a fail-open sends', () => {
    const { subject } = telemetry();
    subject.update(snapshot('mine'));
    subject.polled(200);
    subject.polled(429);
    subject.polled(429);
    subject.polled(429);
    subject.failedOpen('stale');
    expect(onlyMessage('Editor lease failed open')).toMatchObject({
      contexts: {
        lease: expect.objectContaining({
          last_poll_status: 429,
          consecutive_failures: 3,
        }) as unknown,
      },
    });
  });

  it.each(['none', 'pending', 'free'] as const)(
    'reports unsaved work locked behind a holder from %s, once per lock',
    (from) => {
      const { subject } = telemetry();
      subject.update(snapshot(from, { dirty: true }));
      subject.update(snapshot('other', { dirty: true }));
      subject.update(snapshot('taking', { dirty: true }));
      subject.update(snapshot('own_tab', { dirty: true }));
      expect(onlyMessage('Editor lease locked unsaved work')).toEqual({
        level: 'warning',
        tags: {
          lease_event: 'locked_unsaved',
          lease_state: from,
          own_tab: false,
          held_lease: false,
          post_status: 'published',
          dirty_age: '1-10min',
          counted: true,
        },
        contexts: { lease: expect.objectContaining({ unsaved_locks: 1 }) as unknown },
      });
    },
  );

  it('reports unsaved work once until the tab has nothing unsaved, however often it is locked', () => {
    const { subject } = telemetry();
    subject.update(snapshot('none', { dirty: true }));
    subject.update(snapshot('other', { dirty: true }));
    // Idle, then a catch-up read, then a stale fail-open: each locks the same work again.
    subject.update(snapshot('pending', { dirty: true }));
    subject.update(snapshot('other', { dirty: true }));
    subject.update(snapshot('free', { dirty: true }));
    subject.update(snapshot('other', { dirty: true }));
    subject.update(snapshot('none', { dirty: true }));
    subject.update(snapshot('other', { dirty: true }));
    expect(messageNamed('Editor lease locked unsaved work')).toHaveLength(1);

    subject.update(snapshot('free'));
    subject.update(snapshot('free', { dirty: true }));
    subject.update(snapshot('other', { dirty: true }));
    expect(messageNamed('Editor lease locked unsaved work')).toHaveLength(2);
  });

  it('leaves unsaved work a loss reported to the loss, though a catch-up read locks it again', () => {
    const { subject } = telemetry();
    subject.update(snapshot('mine', { dirty: true }));
    subject.update(snapshot('other', { dirty: true, lost: true }));
    subject.update(snapshot('free', { dirty: true }));
    subject.update(snapshot('pending', { dirty: true }));
    subject.update(snapshot('other', { dirty: true }));
    expect(messageNamed('Editor lease locked unsaved work')).toEqual([]);
  });

  it.each(['pending', 'none'] as const)(
    'says unsaved work typed under the lease was locked after a %s spell lost it',
    (spell) => {
      const { subject } = telemetry();
      subject.update(snapshot('mine'));
      subject.update(snapshot('mine', { dirty: true }));
      subject.update(snapshot(spell, { dirty: true }));
      subject.update(snapshot('other', { dirty: true }));
      expect(onlyMessage('Editor lease locked unsaved work')).toMatchObject({
        tags: { lease_state: spell, held_lease: true },
      });
    },
  );

  it('says unsaved work was locked behind its own other tab', () => {
    const { subject } = telemetry();
    subject.update(snapshot('free', { dirty: true }));
    subject.update(snapshot('own_tab', { dirty: true }));
    expect(onlyMessage('Editor lease locked unsaved work')).toMatchObject({
      tags: { lease_state: 'free', own_tab: true },
    });
  });

  it('leaves a lost race, a loss, an outdated copy and a clean tab to their own reports', () => {
    const { subject } = telemetry();
    subject.update(snapshot('free', { dirty: true }));
    subject.discardingTyping('race_revert', 3_000, { before: 10, after: 5 })(false);
    subject.update(snapshot('other', { dirty: true }));
    subject.update(snapshot('free', { dirty: true }));
    subject.update(snapshot('pending', { dirty: true }));
    subject.discardingTyping('race_revert', 3_000, { before: 10, after: 5 })(true);
    subject.update(snapshot('other', { dirty: true }));
    subject.update(snapshot('mine', { dirty: true }));
    subject.update(snapshot('other', { dirty: true, lost: true }));
    subject.update(snapshot('outdated', { dirty: true }));
    subject.update(snapshot('other', { dirty: true }));
    subject.update(snapshot('free'));
    subject.update(snapshot('other'));
    expect(messageNamed('Editor lease locked unsaved work')).toEqual([]);
  });

  it('reports a lost race that discarded nothing, whatever the age of what is unsaved', () => {
    const { subject } = telemetry();
    // A save that landed while the writer kept typing leaves only seconds unsaved.
    subject.measureWith(noLengths, () => ({ unsavedMs: 3_000, postStatus: 'draft' }));
    subject.update(snapshot('free', { dirty: true }));
    subject.update(snapshot('other', { dirty: true }));
    expect(onlyMessage('Editor lease locked unsaved work')).toMatchObject({
      tags: { lease_state: 'free', dirty_age: '2-10s' },
    });
  });

  it('reports the next lock after a lost race discarded its typing', () => {
    const { subject } = telemetry();
    subject.update(snapshot('free', { dirty: true }));
    subject.discardingTyping('race_revert', 3_000, { before: 10, after: 5 })(true);
    subject.update(snapshot('other', { dirty: true }));
    subject.update(snapshot('free', { dirty: true }));
    subject.update(snapshot('other', { dirty: true }));
    expect(messageNamed('Editor lease locked unsaved work')).toHaveLength(1);
  });

  it('reports a new outdated lock once the last one ended', () => {
    const { subject } = telemetry();
    subject.update(snapshot('mine'));
    subject.update(snapshot('outdated', { dirty: true }));
    subject.update(snapshot('mine'));
    subject.update(snapshot('outdated', { dirty: true }));
    expect(messageNamed('Editor lease outdated')).toHaveLength(2);
  });

  it('reports unsaved work discarded by a reload over an outdated copy', () => {
    const { subject } = telemetry();
    subject.update(snapshot('outdated', { dirty: true }));
    // As the document was before the reload, which leaves nothing unsaved.
    subject.reloadDiscarded(
      { before: 50, after: 40 },
      { unsavedMs: 4_000_000, postStatus: 'draft' },
    );
    expect(onlyMessage('Editor lease discarded typing')).toEqual({
      level: 'warning',
      tags: {
        lease_event: 'reload_discarded',
        discard_size: 'under-20',
        post_status: 'draft',
        dirty_age: '1-24h',
        counted: true,
      },
      contexts: { lease: expect.objectContaining({ reload_discards: 1 }) as unknown },
    });
  });
});

describe('useLeaseTelemetry', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('is on the scope while mounted, through a StrictMode remount, and off it after', () => {
    const hook = renderHook(() => useLeaseTelemetry(true), { reactStrictMode: true });
    expect(Sentry.setTags).toHaveBeenLastCalledWith({ editor_lease: 'on' });
    hook.unmount();
    expect(Sentry.setTags).toHaveBeenLastCalledWith(
      expect.objectContaining({ editor_lease: undefined }),
    );
    expect(Sentry.setContext).toHaveBeenLastCalledWith('lease', null);
  });

  it('reports a lock still refusing keys when the page hides', () => {
    renderHook(() => {
      const subject = useLeaseTelemetry(true);
      useLeaseTelemetrySnapshot(subject, snapshot('other'), noLengths);
    });
    act(() => {
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
      window.dispatchEvent(new Event('pagehide'));
    });
    expect(messageNamed('Editor refused typing while locked')).toHaveLength(1);
  });

  it('sends a loss still waiting on its flush when the page is hidden, and not when shown', () => {
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    const hook = renderHook(
      ({ state }) => {
        const subject = useLeaseTelemetry(true);
        useLeaseTelemetrySnapshot(subject, state, noLengths);
      },
      { initialProps: { state: snapshot('mine', { dirty: true }) } },
    );
    hook.rerender({ state: snapshot('other', { lost: true, dirty: true }) });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(messageNamed('Editor lease taken over')).toHaveLength(0);

    visibility.mockReturnValue('hidden');
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(onlyMessage('Editor lease taken over')).toMatchObject({
      tags: { lease_event: 'lost', flush_outcome: 'unsettled' },
    });
    visibility.mockRestore();
  });

  it('stops listening for the page hiding once the editor closes', () => {
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    const removed = vi.spyOn(document, 'removeEventListener');
    const hook = renderHook(() => useLeaseTelemetry(true));
    hook.unmount();
    expect(removed).toHaveBeenCalledWith('visibilitychange', expect.any(Function));
    removed.mockRestore();
    visibility.mockRestore();
  });

  it.each(['lapse', 'recheck'] as const)(
    'reports an outdated lock found by %s as such',
    (outdatedBy) => {
      const hook = renderHook(
        ({ state }) => {
          const subject = useLeaseTelemetry(true);
          useLeaseTelemetrySnapshot(subject, state, noLengths);
        },
        { initialProps: { state: snapshot('mine') } },
      );
      hook.rerender({ state: snapshot('outdated', { outdatedBy }) });
      expect(onlyMessage('Editor lease outdated')).toMatchObject({
        tags: { lease_event: outdatedBy },
      });
    },
  );

  it('counts keys the editor refuses while locked, and none once it opens', () => {
    const hook = renderHook(
      ({ state }) => {
        const subject = useLeaseTelemetry(true);
        useLeaseTelemetrySnapshot(subject, snapshot(state), noLengths);
        return subject;
      },
      { initialProps: { state: 'other' as LeaseState } },
    );
    const type = (key: string) =>
      act(() => {
        document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      });
    type('a');
    type('b');
    type('Shift');
    hook.rerender({ state: 'free' });
    type('c');
    hook.unmount();
    expect(onlyMessage('Editor refused typing while locked')).toMatchObject({
      contexts: { lease_refused: { keys: 2 } },
    });
  });
});
