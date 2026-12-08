import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ActivePresence } from '@/shared/presence/presence-api';
import type { LeaseStatus } from '@/shared/presence/use-presence';
import type { DocumentReloadOptions, ReloadOutcome } from '@/editor/session/use-editor-session';
import {
  CATCH_UP_MS,
  INITIAL_TRACK,
  RACE_WINDOW_MS,
  RECHECK_MAX_MS,
  RECHECK_MS,
  TAKEOVER_GRACE_MS,
  TAKEOVER_MAX_MS,
  advanceLease,
  releaseOutdated,
  useEditLease,
} from './use-edit-lease';

const ME = 'm'.repeat(24);
const OTHER = 'o'.repeat(24);
const POST = 'p'.repeat(24);
const mine: LeaseStatus = { userId: ME, mine: true };
const theirs: LeaseStatus = { userId: OTHER, mine: false };
const present = (ts: number): ActivePresence[] => [
  { userId: OTHER, resourceId: POST, resourceType: 'post', ts },
];

describe('advanceLease', () => {
  it('finds the copy fresh on a first answer and behind on any later one', () => {
    const first = advanceLease(INITIAL_TRACK, mine);
    expect(first).toMatchObject({ answered: true, syncing: false, sync: 0 });

    const waited = advanceLease(advanceLease(INITIAL_TRACK, theirs), { ...mine });
    expect(waited).toMatchObject({ syncing: true, sync: 1, holder: OTHER, lost: false });

    const recovered = advanceLease(advanceLease(first, null), { ...mine });
    expect(recovered).toMatchObject({ syncing: true, sync: 1 });
  });

  it('finds the copy behind once a hold lapsed and was given back, and not while it is kept', () => {
    const held = advanceLease(INITIAL_TRACK, mine);
    expect(advanceLease(held, { ...mine })).toMatchObject({ syncing: false, sync: 0 });
    const regained = advanceLease(held, { ...mine, regained: 1 });
    expect(regained).toMatchObject({ syncing: true, sync: 1, claims: 0 });
    // Later answers carry the same count, and are not read for again.
    const read = { ...regained, syncing: false };
    expect(advanceLease(read, { ...mine, regained: 1 })).toMatchObject({ syncing: false, sync: 1 });
    expect(advanceLease(read, { ...mine, regained: 2 })).toMatchObject({ syncing: true, sync: 2 });
    expect(advanceLease(advanceLease(held, 'pending'), { ...mine })).toMatchObject({
      syncing: true,
      sync: 1,
    });
  });

  it('marks the lease lost only for a tab that held it', () => {
    expect(advanceLease(INITIAL_TRACK, theirs).lost).toBe(false);
    expect(advanceLease(advanceLease(INITIAL_TRACK, mine), theirs).lost).toBe(true);
  });

  it('keeps an outdated copy outdated, lost or raced by nobody, when someone else holds the lease', () => {
    const held = { ...advanceLease(INITIAL_TRACK, mine), outdated: true };
    expect(advanceLease(held, theirs)).toMatchObject({ outdated: true, lost: false });
    const released = { ...advanceLease(INITIAL_TRACK, 'free'), outdated: true };
    expect(advanceLease(released, theirs)).toMatchObject({ outdated: true, beaten: 0 });
  });

  it('finds a free document ready as it was read, and behind once someone has held it', () => {
    expect(advanceLease(INITIAL_TRACK, 'free')).toMatchObject({
      answered: true,
      syncing: false,
      sync: 0,
    });
    const released = advanceLease(advanceLease(INITIAL_TRACK, theirs), 'free');
    expect(released).toMatchObject({ syncing: true, sync: 1, lost: false });
  });

  it('catches up a tab kept from editing when the lease stops being kept', () => {
    expect(advanceLease(INITIAL_TRACK, null)).toMatchObject({ syncing: false, sync: 0 });
    expect(advanceLease(advanceLease(INITIAL_TRACK, mine), null)).toMatchObject({
      syncing: false,
      sync: 0,
    });
    expect(advanceLease(advanceLease(INITIAL_TRACK, 'free'), null)).toMatchObject({
      syncing: false,
      sync: 0,
    });
    expect(advanceLease(advanceLease(INITIAL_TRACK, theirs), null)).toMatchObject({
      syncing: true,
      sync: 1,
    });
  });

  it('counts taking a free lease, and finding a free one held after all', () => {
    const free = advanceLease(INITIAL_TRACK, 'free');
    expect(advanceLease(free, mine)).toMatchObject({ claims: 1, beaten: 0, syncing: false });
    expect(advanceLease(free, theirs)).toMatchObject({ claims: 0, beaten: 1 });
    // A lease this tab held and lost was not found free.
    expect(advanceLease(advanceLease(INITIAL_TRACK, mine), theirs)).toMatchObject({ beaten: 0 });
    expect(advanceLease(advanceLease(INITIAL_TRACK, theirs), { ...mine })).toMatchObject({
      claims: 0,
    });
  });
});

describe('releaseOutdated', () => {
  const tookOver: LeaseStatus = { ...mine, takenAt: 1 };

  it('lets go of a lease the tab claimed, and keeps one it took over, once outdated', () => {
    expect(releaseOutdated(null, false, mine)).toBeNull();
    expect(releaseOutdated(null, true, mine)).toBe(true);
    expect(releaseOutdated(null, true, 'free')).toBe(true);
    expect(releaseOutdated(null, true, tookOver)).toBe(false);
  });

  it('keeps a taken-over lease through answers that say nothing, until someone else holds it', () => {
    let release = releaseOutdated(null, true, tookOver);
    for (const lease of [null, 'pending', { ...mine }, 'free'] as LeaseStatus[]) {
      release = releaseOutdated(release, true, lease);
      expect(release).toBe(false);
    }
    release = releaseOutdated(release, true, theirs);
    expect(release).toBe(true);
    expect(releaseOutdated(release, true, 'free')).toBe(true);
    expect(releaseOutdated(release, false, 'free')).toBeNull();
  });
});

describe('useEditLease', () => {
  const setup = (lease: LeaseStatus, dirty = false, createdHere = false) => {
    const ports = {
      isDirty: vi.fn(() => dirty),
      flush: vi.fn(),
      reload: vi
        .fn<(options: DocumentReloadOptions) => Promise<ReloadOutcome>>()
        .mockResolvedValue('reloaded'),
      hasNewerVersion: vi.fn<() => Promise<boolean | null>>().mockResolvedValue(false),
      revert: vi.fn(() => true),
      onDiscardingTyping: vi.fn(),
    };
    const hook = renderHook(
      (props: { lease: LeaseStatus; active: ActivePresence[] }) =>
        useEditLease({ ...props, currentUserId: ME, createdHere, ...ports }),
      { initialProps: { lease, active: [] as ActivePresence[] } },
    );
    return { hook, ports };
  };

  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('leaves the editor alone when there is no lease, and waits while the answer is pending', () => {
    expect(setup(null).hook.result.current).toEqual({ locked: false });
    expect(setup('pending').hook.result.current).toEqual({ locked: true, reason: 'pending' });
  });

  it('leaves a document this tab created open while the first answer is pending, and only then', () => {
    const { hook } = setup(null, true, true);
    hook.rerender({ lease: 'pending', active: [] });
    expect(hook.result.current).toEqual({ locked: false });
    hook.rerender({ lease: mine, active: [] });
    hook.rerender({ lease: 'pending', active: [] });
    expect(hook.result.current).toEqual({ locked: true, reason: 'pending' });
  });

  it('opens at once for the tab the first answer names, without reading again', async () => {
    const { hook, ports } = setup('pending');
    hook.rerender({ lease: mine, active: [] });
    await act(() => vi.advanceTimersByTimeAsync(TAKEOVER_MAX_MS));
    expect(hook.result.current).toEqual({ locked: false });
    expect(ports.reload).not.toHaveBeenCalled();
  });

  it('says who holds the document, and whether that is another of the writer’s tabs', () => {
    expect(setup(theirs).hook.result.current).toEqual({
      locked: true,
      reason: 'held',
      userId: OTHER,
      ownTab: false,
      lost: false,
      raced: false,
    });
    expect(setup({ userId: ME, mine: false }).hook.result.current).toMatchObject({ ownTab: true });
  });

  it('reads the latest copy before opening when the holder leaves', async () => {
    const { hook, ports } = setup(theirs);
    hook.rerender({ lease: { ...mine }, active: [] });
    expect(hook.result.current).toEqual({ locked: true, reason: 'pending', reading: true });
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(ports.reload).toHaveBeenCalledTimes(1);
    expect(hook.result.current).toEqual({ locked: false });
  });

  it('reads the latest copy before opening when presence stops answering about a held document', async () => {
    const { hook, ports } = setup(theirs);
    hook.rerender({ lease: null, active: [] });
    expect(hook.result.current).toEqual({ locked: true, reason: 'pending', reading: true });
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(ports.reload).toHaveBeenCalledTimes(1);
    expect(hook.result.current).toEqual({ locked: false });
  });

  it('stays locked as outdated when presence stops answering and unsaved work is behind', async () => {
    const { hook, ports } = setup(theirs, true);
    ports.hasNewerVersion.mockResolvedValue(true);
    hook.rerender({ lease: null, active: [] });
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(ports.reload).not.toHaveBeenCalled();
    expect(hook.result.current).toEqual({ locked: true, reason: 'outdated' });
  });

  it('opens on the copy it has when the read takes too long, and a late reload changes nothing here', async () => {
    const { hook, ports } = setup(theirs);
    let land!: (outcome: ReloadOutcome) => void;
    ports.reload.mockReturnValue(
      new Promise<ReloadOutcome>((resolve) => {
        land = resolve;
      }),
    );
    hook.rerender({ lease: null, active: [] });
    await act(() => vi.advanceTimersByTimeAsync(CATCH_UP_MS - 1));
    expect(hook.result.current).toEqual({ locked: true, reason: 'pending', reading: true });
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(hook.result.current).toEqual({ locked: false });
    await act(async () => {
      land('reloaded');
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(hook.result.current).toEqual({ locked: false });
  });

  it('withdraws a catch-up read it stopped waiting for', async () => {
    const { hook, ports } = setup(theirs);
    ports.reload.mockReturnValue(new Promise(() => {}));
    hook.rerender({ lease: null, active: [] });
    await act(() => vi.advanceTimersByTimeAsync(0));
    const options = ports.reload.mock.calls[0][0];
    expect(options.source).toBe('catch_up');
    expect(options.discardUnsaved).toBeUndefined();
    expect(options.onlyIf?.()).toBe(true);

    await act(() => vi.advanceTimersByTimeAsync(CATCH_UP_MS));

    expect(hook.result.current).toEqual({ locked: false });
    expect(options.onlyIf?.()).toBe(false);
  });

  it('opens with unsaved work when the question about a later version takes too long', async () => {
    const { hook, ports } = setup(theirs, true);
    ports.hasNewerVersion.mockReturnValue(new Promise<boolean>(() => {}));
    hook.rerender({ lease: null, active: [] });
    await act(() => vi.advanceTimersByTimeAsync(CATCH_UP_MS));
    expect(hook.result.current).toEqual({ locked: false });
  });

  it('keeps unsaved work in the tab when the lease comes back held by someone else', async () => {
    const { hook, ports } = setup('free', true);
    hook.rerender({ lease: null, active: [] });
    hook.rerender({ lease: theirs, active: [] });
    await act(() => vi.advanceTimersByTimeAsync(0));
    // They claimed a free lease and read nothing more: a save from here would land on their copy.
    expect(ports.flush).not.toHaveBeenCalled();
    expect(ports.revert).not.toHaveBeenCalled();
    expect(hook.result.current).toMatchObject({ locked: true, reason: 'held', lost: false });
  });

  it('stays outdated while it checks again, and after a check that takes too long', async () => {
    const { hook, ports } = setup('free', true);
    ports.hasNewerVersion.mockResolvedValue(true);
    hook.rerender({ lease: mine, active: [] });
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(hook.result.current).toEqual({ locked: true, reason: 'outdated' });

    hook.rerender({ lease: null, active: [] });
    ports.hasNewerVersion.mockReturnValue(new Promise<boolean>(() => {}));
    hook.rerender({ lease: 'free', active: [] });
    expect(hook.result.current).toEqual({ locked: true, reason: 'outdated' });
    await act(() => vi.advanceTimersByTimeAsync(CATCH_UP_MS));
    expect(hook.result.current).toEqual({ locked: true, reason: 'outdated' });
  });

  it('drops a check of a claimed copy that comes back once the tab no longer holds the lease', async () => {
    const { hook, ports } = setup('free', true);
    let answer!: (newer: boolean) => void;
    ports.hasNewerVersion.mockReturnValue(
      new Promise<boolean>((resolve) => {
        answer = resolve;
      }),
    );
    hook.rerender({ lease: mine, active: [] });
    await act(() => vi.advanceTimersByTimeAsync(0));
    hook.rerender({ lease: null, active: [] });
    await act(async () => {
      answer(true);
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(hook.result.current).toEqual({ locked: false });
  });

  it('reads again when the lease comes back after a spell with none', async () => {
    const { hook, ports } = setup(theirs);
    hook.rerender({ lease: null, active: [] });
    await act(() => vi.advanceTimersByTimeAsync(0));
    hook.rerender({ lease: 'free', active: [] });
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(ports.reload).toHaveBeenCalledTimes(2);
    expect(hook.result.current).toEqual({ locked: false });
  });

  it('reads the latest copy into a clean tab whose hold lapsed while someone saved', async () => {
    const { hook, ports } = setup(mine);
    ports.hasNewerVersion.mockResolvedValue(true);
    hook.rerender({ lease: { ...mine, regained: 1 }, active: [] });
    expect(hook.result.current).toEqual({ locked: true, reason: 'pending', reading: true });
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(ports.reload).toHaveBeenCalledTimes(1);
    expect(ports.reload.mock.calls[0][0].source).toBe('lapse');
    expect(hook.result.current).toEqual({ locked: false });
  });

  it.each(['free', null] as const)(
    'reads the latest copy as usual when someone holds the post after a lapse, then it is %s',
    async (after) => {
      const { hook, ports } = setup(mine);
      hook.rerender({ lease: { ...mine, regained: 1 }, active: [] });
      await act(() => vi.advanceTimersByTimeAsync(0));
      hook.rerender({ lease: theirs, active: [] });
      hook.rerender({ lease: after, active: [] });
      await act(() => vi.advanceTimersByTimeAsync(0));
      expect(ports.reload).toHaveBeenCalledTimes(1);
      expect(hook.result.current).toEqual({ locked: false });
    },
  );

  it('reads again when the lease stops being kept while it checks a lapsed hold', async () => {
    const { hook, ports } = setup(mine, true);
    let answer: (newer: boolean) => void = () => {};
    ports.hasNewerVersion.mockReturnValueOnce(
      new Promise<boolean>((resolve) => {
        answer = resolve;
      }),
    );
    hook.rerender({ lease: { ...mine, regained: 1 }, active: [] });
    await act(() => vi.advanceTimersByTimeAsync(0));
    ports.hasNewerVersion.mockResolvedValue(true);
    hook.rerender({ lease: null, active: [] });
    await act(() => vi.advanceTimersByTimeAsync(0));
    answer(true);
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(ports.hasNewerVersion).toHaveBeenCalledTimes(2);
    expect(hook.result.current).toEqual({ locked: true, reason: 'outdated' });
  });

  it('reads the latest copy as usual when its lease comes back from someone else with an old count', async () => {
    const { hook, ports } = setup(mine);
    hook.rerender({ lease: { ...mine, regained: 1 }, active: [] });
    await act(() => vi.advanceTimersByTimeAsync(0));
    hook.rerender({ lease: theirs, active: [] });
    hook.rerender({ lease: { ...mine, regained: 1 }, active: [] });
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(ports.reload).toHaveBeenCalledTimes(1);
    expect(hook.result.current).toEqual({ locked: false });
  });

  it('withdraws the reload of a lapsed hold whose question came back after the tab opened', async () => {
    const { hook, ports } = setup(mine);
    let answer!: (newer: boolean) => void;
    ports.hasNewerVersion.mockReturnValueOnce(
      new Promise<boolean>((resolve) => {
        answer = resolve;
      }),
    );
    hook.rerender({ lease: { ...mine, regained: 1 }, active: [] });
    await act(() => vi.advanceTimersByTimeAsync(CATCH_UP_MS));
    expect(hook.result.current).toEqual({ locked: false });
    await act(async () => {
      answer(true);
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(ports.reload).toHaveBeenCalledTimes(1);
    expect(ports.reload.mock.calls[0][0]?.onlyIf?.()).toBe(false);
  });

  it('leaves a clean tab as it is when its hold lapsed and nobody saved', async () => {
    const { hook, ports } = setup(mine);
    hook.rerender({ lease: { ...mine, regained: 1 }, active: [] });
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(ports.hasNewerVersion).toHaveBeenCalledTimes(1);
    expect(ports.reload).not.toHaveBeenCalled();
    expect(hook.result.current).toEqual({ locked: false });
  });

  it('keeps unsaved work and locks as outdated when a lapsed hold comes back over a later save', async () => {
    const { hook, ports } = setup(mine, true);
    ports.hasNewerVersion.mockResolvedValue(true);
    hook.rerender({ lease: { ...mine, regained: 1 }, active: [] });
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(ports.reload).not.toHaveBeenCalled();
    expect(hook.result.current).toEqual({ locked: true, reason: 'outdated', foundBy: 'lapse' });
  });

  it('reads nothing again while a hold is kept', async () => {
    const { hook, ports } = setup(mine, true);
    hook.rerender({ lease: { ...mine }, active: [] });
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(ports.hasNewerVersion).not.toHaveBeenCalled();
    expect(ports.reload).not.toHaveBeenCalled();
    expect(hook.result.current).toEqual({ locked: false });
  });

  it('keeps unsaved work rather than read over it, and opens when nothing was saved meanwhile', async () => {
    const { hook, ports } = setup(theirs, true);
    hook.rerender({ lease: { ...mine }, active: [] });
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(ports.hasNewerVersion).toHaveBeenCalledTimes(1);
    expect(ports.reload).not.toHaveBeenCalled();
    expect(hook.result.current).toEqual({ locked: false });
  });

  it('stays locked over a version saved meanwhile until the unsaved work is gone', async () => {
    const { hook, ports } = setup(theirs, true);
    ports.hasNewerVersion.mockResolvedValue(true);
    const held = { ...mine };
    hook.rerender({ lease: held, active: [] });
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(ports.reload).not.toHaveBeenCalled();
    expect(hook.result.current).toEqual({ locked: true, reason: 'outdated' });

    // The writer's own reload is what leaves nothing unsaved.
    ports.isDirty.mockReturnValue(false);
    hook.rerender({ lease: held, active: [] });
    expect(hook.result.current).toEqual({ locked: false });
  });

  it('stays outdated through someone else’s hold until a reload leaves nothing unsaved', async () => {
    const { hook, ports } = setup(theirs, true);
    ports.hasNewerVersion.mockResolvedValue(true);
    hook.rerender({ lease: { ...mine }, active: [] });
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(hook.result.current).toEqual({ locked: true, reason: 'outdated' });

    hook.rerender({ lease: theirs, active: [] });
    expect(hook.result.current).toEqual({ locked: true, reason: 'outdated' });
    hook.rerender({ lease: 'free', active: [] });
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(hook.result.current).toEqual({ locked: true, reason: 'outdated' });

    ports.isDirty.mockReturnValue(false);
    hook.rerender({ lease: theirs, active: [] });
    expect(hook.result.current).toMatchObject({ locked: true, reason: 'held' });
  });

  it('puts nothing back, and saves nothing, when another tab takes the lease an outdated tab let go', async () => {
    const { hook, ports } = setup('free', true);
    ports.hasNewerVersion.mockResolvedValue(true);
    hook.rerender({ lease: mine, active: [] });
    await act(() => vi.advanceTimersByTimeAsync(0));
    // Released, as the editor does for an outdated tab, moments after typing began.
    hook.rerender({ lease: 'free', active: [] });
    hook.rerender({ lease: theirs, active: [] });
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(ports.revert).not.toHaveBeenCalled();
    expect(ports.reload).not.toHaveBeenCalled();
    expect(ports.flush).not.toHaveBeenCalled();
    expect(hook.result.current).toEqual({ locked: true, reason: 'outdated' });
  });

  it('saves nothing when a tab that took over onto an outdated copy loses the lease', async () => {
    const { hook, ports } = setup(theirs, true);
    ports.hasNewerVersion.mockResolvedValue(true);
    hook.rerender({ lease: { ...mine, takenAt: 1 }, active: [] });
    await act(() => vi.advanceTimersByTimeAsync(TAKEOVER_MAX_MS));
    expect(hook.result.current).toEqual({ locked: true, reason: 'outdated' });

    hook.rerender({ lease: theirs, active: [] });
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(ports.flush).not.toHaveBeenCalled();
    expect(hook.result.current).toEqual({ locked: true, reason: 'outdated' });
  });

  it('never opens a tab known to be outdated when a later check takes too long', async () => {
    const { hook, ports } = setup(theirs, true);
    ports.hasNewerVersion.mockResolvedValue(true);
    hook.rerender({ lease: { ...mine }, active: [] });
    await act(() => vi.advanceTimersByTimeAsync(0));
    hook.rerender({ lease: theirs, active: [] });

    ports.hasNewerVersion.mockReturnValue(new Promise<boolean>(() => {}));
    hook.rerender({ lease: { ...mine }, active: [] });
    await act(() => vi.advanceTimersByTimeAsync(CATCH_UP_MS));
    expect(hook.result.current).toEqual({ locked: true, reason: 'outdated' });
  });

  it('waits the longest after a takeover while the holder is on the document, whatever it has sent since', async () => {
    const { hook, ports } = setup(theirs);
    const taken = { ...mine, takenAt: 5_000 };
    hook.rerender({ lease: taken, active: present(4_000) });
    expect(hook.result.current).toEqual({ locked: true, reason: 'taking' });
    // A later heartbeat can be another of the holder's tabs, so it is no sign the holder heard.
    hook.rerender({ lease: taken, active: present(6_000) });
    await act(() => vi.advanceTimersByTimeAsync(TAKEOVER_MAX_MS - 1));
    expect(ports.reload).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(ports.reload).toHaveBeenCalledTimes(1);
    expect(hook.result.current).toEqual({ locked: false });
  });

  it('waits the longest after taking over from the writer’s own other tab, which is never listed', async () => {
    const { hook, ports } = setup({ userId: ME, mine: false });
    hook.rerender({ lease: { ...mine, takenAt: 5_000 }, active: [] });
    await act(() => vi.advanceTimersByTimeAsync(TAKEOVER_MAX_MS - 1));
    expect(ports.reload).not.toHaveBeenCalled();
    expect(hook.result.current).toEqual({ locked: true, reason: 'taking' });
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(ports.reload).toHaveBeenCalledTimes(1);
    expect(hook.result.current).toEqual({ locked: false });
  });

  it('waits only the grace period once the tab it took the lease from says it knows', async () => {
    const { hook, ports } = setup({ userId: ME, mine: false });
    const taken = { ...mine, takenAt: 5_000 };
    hook.rerender({ lease: taken, active: [] });
    await act(() => vi.advanceTimersByTimeAsync(1_000));
    expect(hook.result.current).toEqual({ locked: true, reason: 'taking' });

    hook.rerender({ lease: { ...taken, heard: true }, active: [] });
    await act(() => vi.advanceTimersByTimeAsync(TAKEOVER_GRACE_MS - 1));
    expect(ports.reload).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(ports.reload).toHaveBeenCalledTimes(1);
    expect(hook.result.current).toEqual({ locked: false });
  });

  it('waits only the grace period when the holder has already gone', async () => {
    const { hook, ports } = setup(theirs);
    hook.rerender({ lease: { ...mine, takenAt: 5_000 }, active: [] });
    await act(() => vi.advanceTimersByTimeAsync(TAKEOVER_GRACE_MS));
    expect(ports.reload).toHaveBeenCalledTimes(1);
    expect(hook.result.current).toEqual({ locked: false });
  });

  it('gives up waiting on a holder that never polls again', async () => {
    const { hook, ports } = setup(theirs);
    hook.rerender({ lease: { ...mine, takenAt: 5_000 }, active: present(4_000) });
    await act(() => vi.advanceTimersByTimeAsync(TAKEOVER_MAX_MS - 1));
    expect(hook.result.current).toEqual({ locked: true, reason: 'taking' });
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(ports.reload).toHaveBeenCalledTimes(1);
    expect(hook.result.current).toEqual({ locked: false });
  });

  it('saves the draft at once and locks when another tab takes the lease', async () => {
    const { hook, ports } = setup(mine);
    expect(hook.result.current).toEqual({ locked: false });
    hook.rerender({ lease: theirs, active: present(1_000) });
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(ports.flush).toHaveBeenCalledTimes(1);
    expect(hook.result.current).toMatchObject({ locked: true, reason: 'held', lost: true });

    hook.rerender({ lease: { ...mine, takenAt: 9_000 }, active: [] });
    await act(() => vi.advanceTimersByTimeAsync(TAKEOVER_GRACE_MS));
    expect(hook.result.current).toEqual({ locked: false });
    expect(ports.flush).toHaveBeenCalledTimes(1);
  });

  it('stays locked when the lease moves on again during a takeover', async () => {
    const { hook, ports } = setup(theirs);
    hook.rerender({ lease: { ...mine, takenAt: 5_000 }, active: present(4_000) });
    hook.rerender({ lease: theirs, active: present(6_000) });
    await act(() => vi.advanceTimersByTimeAsync(TAKEOVER_MAX_MS));
    expect(ports.reload).not.toHaveBeenCalled();
    expect(hook.result.current).toMatchObject({ locked: true, reason: 'held' });
  });

  it('leaves a document nobody holds open for editing', async () => {
    const { hook, ports } = setup('pending');
    hook.rerender({ lease: 'free', active: [] });
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(hook.result.current).toEqual({ locked: false });
    expect(ports.reload).not.toHaveBeenCalled();
  });

  it('reads the latest copy before opening once the holder has left it free', async () => {
    const { hook, ports } = setup(theirs);
    hook.rerender({ lease: 'free', active: [] });
    expect(hook.result.current).toEqual({ locked: true, reason: 'pending', reading: true });
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(ports.reload).toHaveBeenCalledTimes(1);
    expect(hook.result.current).toEqual({ locked: false });
  });

  it('checks its copy when it takes a free lease, and keeps what it typed when the copy is the latest', async () => {
    const { hook, ports } = setup('free', true);
    hook.rerender({ lease: mine, active: [] });
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(ports.hasNewerVersion).toHaveBeenCalledTimes(1);
    expect(ports.reload).not.toHaveBeenCalled();
    expect(hook.result.current).toEqual({ locked: false });
  });

  it('keeps what it typed and locks as outdated when it took a free lease on an older copy', async () => {
    const { hook, ports } = setup('free', true);
    ports.hasNewerVersion.mockResolvedValue(true);
    hook.rerender({ lease: mine, active: [] });
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(ports.reload).not.toHaveBeenCalled();
    expect(hook.result.current).toEqual({ locked: true, reason: 'outdated' });
  });

  it('leaves unsaved work alone when the lease is lost while its copy is still being checked', async () => {
    const { hook, ports } = setup('free', true);
    let answer!: (newer: boolean) => void;
    ports.hasNewerVersion.mockReturnValue(
      new Promise<boolean>((resolve) => {
        answer = resolve;
      }),
    );
    hook.rerender({ lease: mine, active: [] });
    await act(() => vi.advanceTimersByTimeAsync(0));

    // Another tab takes over before the check comes back.
    hook.rerender({ lease: theirs, active: [] });
    await act(async () => {
      answer(true);
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(ports.reload).not.toHaveBeenCalled();
    expect(hook.result.current).toMatchObject({ locked: true, reason: 'held', lost: true });
  });

  describe('when a free lease turns out to be someone else’s', () => {
    /** Free, then typing begins, then `afterMs` later the answer names another holder. */
    const beatenAfter = async (afterMs: number, revertWorks = true) => {
      const { hook, ports } = setup('free');
      ports.revert.mockReturnValue(revertWorks);
      ports.isDirty.mockReturnValue(true);
      hook.rerender({ lease: 'free', active: [] });
      await act(() => vi.advanceTimersByTimeAsync(afterMs));
      hook.rerender({ lease: theirs, active: [] });
      await act(() => vi.advanceTimersByTimeAsync(0));
      return { hook, ports };
    };

    it('puts back what was typed a moment ago, locks, and says so', async () => {
      const { hook, ports } = await beatenAfter(200);
      expect(ports.revert).toHaveBeenCalledTimes(1);
      // Said before the typing goes, so what is reported is what the writer had.
      expect(ports.onDiscardingTyping).toHaveBeenCalledExactlyOnceWith('race_revert', 200);
      expect(ports.onDiscardingTyping.mock.invocationCallOrder[0]).toBeLessThan(
        ports.revert.mock.invocationCallOrder[0],
      );
      expect(ports.reload).not.toHaveBeenCalled();
      expect(hook.result.current).toMatchObject({ locked: true, reason: 'held', raced: true });
    });

    it('reads the server’s copy when the loaded one cannot be put back', async () => {
      const { ports } = await beatenAfter(200, false);
      expect(ports.reload).toHaveBeenCalledExactlyOnceWith({
        source: 'race_fallback',
        discardUnsaved: true,
        onlyIf: expect.any(Function) as () => boolean,
      });
    });

    it('withdraws that read once the race no longer locks the tab', async () => {
      const { hook, ports } = await beatenAfter(200, false);
      const onlyIf = ports.reload.mock.calls[0][0].onlyIf;
      hook.rerender({ lease: { ...theirs }, active: [] });
      expect(onlyIf?.()).toBe(true);
      // Waiting for an answer is still locked.
      hook.rerender({ lease: 'pending', active: [] });
      expect(onlyIf?.()).toBe(true);

      hook.rerender({ lease: 'free', active: [] });
      await act(() => vi.advanceTimersByTimeAsync(0));

      expect(hook.result.current).not.toMatchObject({ locked: true, reason: 'held' });
      expect(onlyIf?.()).toBe(false);
    });

    it('withdraws that read once a later race has begun', async () => {
      const { hook, ports } = await beatenAfter(200, false);
      const onlyIf = ports.reload.mock.calls[0][0].onlyIf;

      hook.rerender({ lease: 'free', active: [] });
      hook.rerender({ lease: { ...theirs }, active: [] });
      await act(() => vi.advanceTimersByTimeAsync(0));

      expect(onlyIf?.()).toBe(false);
    });

    it.each([true, false])('tells the reporter whether the revert ran (%s)', async (ran) => {
      const settled = vi.fn();
      const { hook, ports } = setup('free');
      ports.onDiscardingTyping.mockReturnValue(settled);
      ports.revert.mockReturnValue(ran);
      ports.isDirty.mockReturnValue(true);
      hook.rerender({ lease: 'free', active: [] });
      await act(() => vi.advanceTimersByTimeAsync(200));
      hook.rerender({ lease: theirs, active: [] });
      await act(() => vi.advanceTimersByTimeAsync(0));
      expect(settled).toHaveBeenCalledExactlyOnceWith(ran);
      expect(settled.mock.invocationCallOrder[0]).toBeGreaterThan(
        ports.revert.mock.invocationCallOrder[0],
      );
    });

    it('keeps work that is older than a moment', async () => {
      const { hook, ports } = await beatenAfter(RACE_WINDOW_MS + 1);
      expect(ports.revert).not.toHaveBeenCalled();
      expect(ports.onDiscardingTyping).not.toHaveBeenCalled();
      expect(ports.reload).not.toHaveBeenCalled();
      expect(hook.result.current).toMatchObject({ locked: true, reason: 'held', raced: false });
    });

    it('has nothing to put back in a tab that was only reading', async () => {
      const { hook, ports } = setup('free');
      hook.rerender({ lease: theirs, active: [] });
      await act(() => vi.advanceTimersByTimeAsync(0));
      expect(ports.revert).not.toHaveBeenCalled();
      expect(ports.onDiscardingTyping).not.toHaveBeenCalled();
      expect(hook.result.current).toMatchObject({ locked: true, reason: 'held', raced: false });
    });
  });

  it('keeps unsaved work when a lease it held is taken, rather than putting it back', async () => {
    const { hook, ports } = setup(mine, true);
    hook.rerender({ lease: theirs, active: [] });
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(ports.revert).not.toHaveBeenCalled();
    expect(hook.result.current).toMatchObject({ lost: true, raced: false });
  });

  describe('on a copy no read has confirmed is current', () => {
    it('asks again once the writer types on a copy whose catch-up read failed, and locks when it is behind', async () => {
      const { hook, ports } = setup(theirs);
      ports.reload.mockResolvedValue('failed');
      hook.rerender({ lease: { ...mine }, active: [] });
      await act(() => vi.advanceTimersByTimeAsync(0));
      expect(hook.result.current).toEqual({ locked: false });

      ports.isDirty.mockReturnValue(true);
      ports.hasNewerVersion.mockResolvedValue(true);
      await act(() => vi.advanceTimersByTimeAsync(RECHECK_MS));
      expect(ports.hasNewerVersion).toHaveBeenCalledTimes(1);
      expect(ports.reload).toHaveBeenCalledTimes(1);
      expect(hook.result.current).toEqual({ locked: true, reason: 'outdated', foundBy: 'recheck' });
    });

    it('offers a later version to a clean tab whose catch-up read was given up on, and locks once the writer edits', async () => {
      const { hook, ports } = setup(theirs);
      ports.reload.mockReturnValueOnce(new Promise<ReloadOutcome>(() => {}));
      hook.rerender({ lease: { ...mine }, active: [] });
      await act(() => vi.advanceTimersByTimeAsync(CATCH_UP_MS));
      expect(hook.result.current).toEqual({ locked: false });

      ports.hasNewerVersion.mockResolvedValue(true);
      ports.reload.mockResolvedValue('withdrawn');
      await act(() => vi.advanceTimersByTimeAsync(RECHECK_MS));
      expect(ports.hasNewerVersion).toHaveBeenCalledTimes(1);
      expect(ports.reload).toHaveBeenCalledTimes(2);
      expect(ports.reload.mock.calls[1][0]?.onlyIf?.()).toBe(false);
      expect(ports.reload.mock.calls.map(([options]) => options.source)).toEqual([
        'catch_up',
        'recheck',
      ]);
      // Offered: nothing more is asked while the writer only reads.
      await act(() => vi.advanceTimersByTimeAsync(RECHECK_MS * 3));
      expect(ports.hasNewerVersion).toHaveBeenCalledTimes(1);
      expect(hook.result.current).toEqual({ locked: false });

      ports.isDirty.mockReturnValue(true);
      hook.rerender({ lease: { ...mine }, active: [] });
      await act(() => vi.advanceTimersByTimeAsync(0));
      expect(ports.hasNewerVersion).toHaveBeenCalledTimes(2);
      expect(ports.reload).toHaveBeenCalledTimes(2);
      expect(hook.result.current).toEqual({ locked: true, reason: 'outdated', foundBy: 'recheck' });
    });

    it('stops asking a clean tab once it is told its copy is current', async () => {
      const { hook, ports } = setup(theirs);
      ports.reload.mockResolvedValueOnce('failed');
      hook.rerender({ lease: { ...mine }, active: [] });
      await act(() => vi.advanceTimersByTimeAsync(0));
      ports.hasNewerVersion.mockResolvedValueOnce(null).mockResolvedValue(false);
      await act(() => vi.advanceTimersByTimeAsync(RECHECK_MS));
      await act(() => vi.advanceTimersByTimeAsync(RECHECK_MS * 2));
      expect(ports.hasNewerVersion).toHaveBeenCalledTimes(2);
      ports.isDirty.mockReturnValue(true);
      hook.rerender({ lease: { ...mine }, active: [] });
      await act(() => vi.advanceTimersByTimeAsync(RECHECK_MS * 3));
      expect(ports.hasNewerVersion).toHaveBeenCalledTimes(2);
      expect(ports.reload).toHaveBeenCalledTimes(1);
      expect(hook.result.current).toEqual({ locked: false });
    });

    it('locks as outdated when the writer began typing while it asked', async () => {
      const { hook, ports } = setup(theirs);
      ports.reload.mockResolvedValueOnce('failed');
      hook.rerender({ lease: { ...mine }, active: [] });
      await act(() => vi.advanceTimersByTimeAsync(0));
      ports.hasNewerVersion.mockImplementation(() => {
        ports.isDirty.mockReturnValue(true);
        return Promise.resolve(true);
      });
      await act(() => vi.advanceTimersByTimeAsync(RECHECK_MS));
      expect(ports.reload).toHaveBeenCalledTimes(1);
      expect(hook.result.current).toEqual({ locked: true, reason: 'outdated', foundBy: 'recheck' });
    });

    it('keeps asking after a question that throws', async () => {
      const { hook, ports } = setup(theirs, true);
      ports.hasNewerVersion
        .mockResolvedValueOnce(null)
        .mockRejectedValueOnce(new Error('broken'))
        .mockResolvedValue(true);
      hook.rerender({ lease: { ...mine }, active: [] });
      await act(() => vi.advanceTimersByTimeAsync(0));
      await act(() => vi.advanceTimersByTimeAsync(RECHECK_MS));
      await act(() => vi.advanceTimersByTimeAsync(RECHECK_MS * 2));
      expect(ports.hasNewerVersion).toHaveBeenCalledTimes(3);
      expect(hook.result.current).toEqual({ locked: true, reason: 'outdated', foundBy: 'recheck' });
    });

    it('opens and asks again after a catch-up read that throws', async () => {
      const { hook, ports } = setup(theirs);
      ports.reload.mockRejectedValueOnce(new Error('broken'));
      hook.rerender({ lease: { ...mine }, active: [] });
      await act(() => vi.advanceTimersByTimeAsync(0));
      expect(hook.result.current).toEqual({ locked: false });
      await act(() => vi.advanceTimersByTimeAsync(RECHECK_MS));
      expect(ports.hasNewerVersion).toHaveBeenCalledTimes(1);
    });

    it('waits out a takeover before asking again', async () => {
      const { hook, ports } = setup(theirs, true);
      ports.hasNewerVersion.mockResolvedValueOnce(null);
      hook.rerender({ lease: { ...mine }, active: [] });
      await act(() => vi.advanceTimersByTimeAsync(0));
      hook.rerender({ lease: theirs, active: present(0) });
      hook.rerender({ lease: { ...mine, takenAt: 5_000 }, active: present(4_000) });
      await act(() => vi.advanceTimersByTimeAsync(TAKEOVER_MAX_MS - 1));
      expect(ports.hasNewerVersion).toHaveBeenCalledTimes(1);
      await act(() => vi.advanceTimersByTimeAsync(1));
      expect(ports.hasNewerVersion).toHaveBeenCalledTimes(2);
    });

    it('asks nothing again of a tab already outdated', async () => {
      const { hook, ports } = setup(theirs, true);
      ports.hasNewerVersion.mockResolvedValueOnce(null).mockResolvedValue(true);
      hook.rerender({ lease: { ...mine }, active: [] });
      await act(() => vi.advanceTimersByTimeAsync(0));
      hook.rerender({ lease: 'free', active: [] });
      hook.rerender({ lease: mine, active: [] });
      await act(() => vi.advanceTimersByTimeAsync(0));
      expect(hook.result.current).toEqual({ locked: true, reason: 'outdated' });
      await act(() => vi.advanceTimersByTimeAsync(RECHECK_MS * 2));
      expect(ports.hasNewerVersion).toHaveBeenCalledTimes(2);
    });

    it('asks nothing again while the lease is pending', async () => {
      const { hook, ports } = setup(theirs, true);
      ports.hasNewerVersion.mockResolvedValueOnce(null);
      hook.rerender({ lease: { ...mine }, active: [] });
      await act(() => vi.advanceTimersByTimeAsync(0));
      hook.rerender({ lease: 'pending', active: [] });
      await act(() => vi.advanceTimersByTimeAsync(RECHECK_MS * 2));
      expect(ports.hasNewerVersion).toHaveBeenCalledTimes(1);
    });

    it('asks again with no lease to obey', async () => {
      const { hook, ports } = setup(theirs, true);
      ports.hasNewerVersion.mockResolvedValueOnce(null).mockResolvedValue(true);
      hook.rerender({ lease: null, active: [] });
      await act(() => vi.advanceTimersByTimeAsync(0));
      expect(hook.result.current).toEqual({ locked: false });
      await act(() => vi.advanceTimersByTimeAsync(RECHECK_MS));
      expect(hook.result.current).toEqual({ locked: true, reason: 'outdated', foundBy: 'recheck' });
    });

    it('asks again ten seconds after a read that told nothing', async () => {
      const { hook, ports } = setup(theirs);
      ports.reload.mockResolvedValueOnce('failed');
      hook.rerender({ lease: { ...mine }, active: [] });
      await act(() => vi.advanceTimersByTimeAsync(0));
      await act(() => vi.advanceTimersByTimeAsync(RECHECK_MS - 1));
      expect(ports.hasNewerVersion).not.toHaveBeenCalled();
      await act(() => vi.advanceTimersByTimeAsync(1));
      expect(ports.hasNewerVersion).toHaveBeenCalledTimes(1);
    });

    it('keeps asking a clean tab whose offer of a later version could not be read', async () => {
      const { hook, ports } = setup(theirs);
      ports.reload.mockResolvedValue('failed');
      hook.rerender({ lease: { ...mine }, active: [] });
      await act(() => vi.advanceTimersByTimeAsync(0));
      ports.hasNewerVersion.mockResolvedValue(true);
      await act(() => vi.advanceTimersByTimeAsync(RECHECK_MS));
      await act(() => vi.advanceTimersByTimeAsync(RECHECK_MS * 2));
      // Two offers tried, while the writer only reads: nothing waits on an edit.
      expect(ports.hasNewerVersion).toHaveBeenCalledTimes(2);
      expect(ports.reload).toHaveBeenCalledTimes(3);
      expect(hook.result.current).toEqual({ locked: false });
    });

    it('locks as outdated when the writer began typing while the later version was being offered', async () => {
      const { hook, ports } = setup(theirs);
      ports.reload.mockResolvedValueOnce('failed').mockImplementation(() => {
        ports.isDirty.mockReturnValue(true);
        return Promise.resolve('withdrawn');
      });
      hook.rerender({ lease: { ...mine }, active: [] });
      await act(() => vi.advanceTimersByTimeAsync(0));
      ports.hasNewerVersion.mockResolvedValue(true);
      await act(() => vi.advanceTimersByTimeAsync(RECHECK_MS));
      expect(hook.result.current).toEqual({ locked: true, reason: 'outdated', foundBy: 'recheck' });
    });

    it('offers nothing once someone else holds the lease before the answer comes', async () => {
      const { hook, ports } = setup(theirs);
      ports.reload.mockResolvedValueOnce('failed');
      hook.rerender({ lease: { ...mine }, active: [] });
      await act(() => vi.advanceTimersByTimeAsync(0));
      let answer!: (newer: boolean | null) => void;
      ports.hasNewerVersion.mockReturnValueOnce(
        new Promise<boolean | null>((resolve) => {
          answer = resolve;
        }),
      );
      await act(() => vi.advanceTimersByTimeAsync(RECHECK_MS));
      hook.rerender({ lease: theirs, active: [] });
      await act(async () => {
        answer(true);
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(ports.reload).toHaveBeenCalledTimes(1);
    });

    it('forgets an offer once a later catch-up reads again', async () => {
      const { hook, ports } = setup(theirs);
      ports.reload.mockResolvedValueOnce('failed').mockResolvedValueOnce('withdrawn');
      hook.rerender({ lease: { ...mine }, active: [] });
      await act(() => vi.advanceTimersByTimeAsync(0));
      ports.hasNewerVersion.mockResolvedValueOnce(true).mockResolvedValue(false);
      await act(() => vi.advanceTimersByTimeAsync(RECHECK_MS));
      expect(ports.reload).toHaveBeenCalledTimes(2);

      ports.reload.mockResolvedValue('failed');
      hook.rerender({ lease: theirs, active: [] });
      hook.rerender({ lease: { ...mine }, active: [] });
      await act(() => vi.advanceTimersByTimeAsync(0));
      await act(() => vi.advanceTimersByTimeAsync(RECHECK_MS));
      // The failed catch-up asks again on the clock, not only at the writer's next edit.
      expect(ports.hasNewerVersion).toHaveBeenCalledTimes(2);
    });

    it('asks again after a claim whose question throws', async () => {
      const { hook, ports } = setup('free', true);
      ports.hasNewerVersion.mockRejectedValueOnce(new Error('broken')).mockResolvedValue(true);
      hook.rerender({ lease: mine, active: [] });
      await act(() => vi.advanceTimersByTimeAsync(0));
      expect(hook.result.current).toEqual({ locked: false });
      await act(() => vi.advanceTimersByTimeAsync(RECHECK_MS));
      expect(hook.result.current).toEqual({ locked: true, reason: 'outdated', foundBy: 'recheck' });
    });

    it('keeps asking while the question fails, and stops once it is answered', async () => {
      const { hook, ports } = setup(theirs, true);
      ports.hasNewerVersion
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null)
        .mockResolvedValue(false);
      hook.rerender({ lease: { ...mine }, active: [] });
      await act(() => vi.advanceTimersByTimeAsync(0));
      expect(hook.result.current).toEqual({ locked: false });
      // Each ask that tells nothing doubles the wait: 10, 20 and 40 seconds.
      for (const [wait, asked] of [
        [RECHECK_MS, 2],
        [RECHECK_MS * 2, 3],
        [RECHECK_MS * 4, 4],
      ]) {
        await act(() => vi.advanceTimersByTimeAsync(wait - 1));
        expect(ports.hasNewerVersion).toHaveBeenCalledTimes(asked - 1);
        await act(() => vi.advanceTimersByTimeAsync(1));
        expect(ports.hasNewerVersion).toHaveBeenCalledTimes(asked);
      }
      await act(() => vi.advanceTimersByTimeAsync(RECHECK_MAX_MS * 3));
      expect(ports.hasNewerVersion).toHaveBeenCalledTimes(4);
      expect(hook.result.current).toEqual({ locked: false });
    });

    it('waits at most a minute between asks that tell nothing', async () => {
      const { hook, ports } = setup(theirs, true);
      ports.hasNewerVersion.mockResolvedValue(null);
      hook.rerender({ lease: { ...mine }, active: [] });
      await act(() => vi.advanceTimersByTimeAsync(0));
      for (const wait of [RECHECK_MS, RECHECK_MS * 2, RECHECK_MS * 4, RECHECK_MAX_MS]) {
        await act(() => vi.advanceTimersByTimeAsync(wait));
      }
      expect(ports.hasNewerVersion).toHaveBeenCalledTimes(5);
      await act(() => vi.advanceTimersByTimeAsync(RECHECK_MAX_MS - 1));
      expect(ports.hasNewerVersion).toHaveBeenCalledTimes(5);
      await act(() => vi.advanceTimersByTimeAsync(1));
      expect(ports.hasNewerVersion).toHaveBeenCalledTimes(6);
    });

    it('starts the wait over at ten seconds after a new catch-up', async () => {
      const { hook, ports } = setup(theirs, true);
      ports.hasNewerVersion.mockResolvedValue(null);
      hook.rerender({ lease: { ...mine }, active: [] });
      await act(() => vi.advanceTimersByTimeAsync(0));
      await act(() => vi.advanceTimersByTimeAsync(RECHECK_MS));
      await act(() => vi.advanceTimersByTimeAsync(RECHECK_MS * 2));
      expect(ports.hasNewerVersion).toHaveBeenCalledTimes(3);

      hook.rerender({ lease: theirs, active: [] });
      hook.rerender({ lease: { ...mine }, active: [] });
      await act(() => vi.advanceTimersByTimeAsync(0));
      expect(ports.hasNewerVersion).toHaveBeenCalledTimes(4);
      await act(() => vi.advanceTimersByTimeAsync(RECHECK_MS));
      expect(ports.hasNewerVersion).toHaveBeenCalledTimes(5);
    });

    it('starts counting asks that tell nothing over after an offer', async () => {
      const { hook, ports } = setup(theirs);
      ports.reload.mockResolvedValueOnce('failed').mockResolvedValue('withdrawn');
      hook.rerender({ lease: { ...mine }, active: [] });
      await act(() => vi.advanceTimersByTimeAsync(0));
      ports.hasNewerVersion.mockResolvedValueOnce(null).mockResolvedValueOnce(true);
      await act(() => vi.advanceTimersByTimeAsync(RECHECK_MS));
      await act(() => vi.advanceTimersByTimeAsync(RECHECK_MS * 2));
      expect(ports.reload).toHaveBeenCalledTimes(2);

      // The writer's first edit asks at once; it tells nothing, so the count of such asks starts
      // over at one and the next waits twenty seconds.
      ports.hasNewerVersion.mockResolvedValueOnce(null).mockResolvedValue(true);
      ports.isDirty.mockReturnValue(true);
      hook.rerender({ lease: { ...mine }, active: [] });
      await act(() => vi.advanceTimersByTimeAsync(0));
      expect(ports.hasNewerVersion).toHaveBeenCalledTimes(3);
      await act(() => vi.advanceTimersByTimeAsync(RECHECK_MS * 2));
      expect(ports.hasNewerVersion).toHaveBeenCalledTimes(4);
      expect(hook.result.current).toEqual({ locked: true, reason: 'outdated', foundBy: 'recheck' });
    });

    it('asks again after an ask that never answers', async () => {
      const { hook, ports } = setup(theirs, true);
      ports.hasNewerVersion
        .mockResolvedValueOnce(null)
        .mockReturnValueOnce(new Promise<boolean | null>(() => {}))
        .mockResolvedValue(true);
      hook.rerender({ lease: { ...mine }, active: [] });
      await act(() => vi.advanceTimersByTimeAsync(0));
      await act(() => vi.advanceTimersByTimeAsync(RECHECK_MS));
      await act(() => vi.advanceTimersByTimeAsync(CATCH_UP_MS));
      await act(() => vi.advanceTimersByTimeAsync(RECHECK_MS * 2));
      expect(ports.hasNewerVersion).toHaveBeenCalledTimes(3);
      expect(hook.result.current).toEqual({ locked: true, reason: 'outdated', foundBy: 'recheck' });
    });

    it('stops asking once a deleted post is found while offering', async () => {
      const { hook, ports } = setup(theirs);
      ports.reload.mockResolvedValueOnce('failed').mockResolvedValue('gone');
      hook.rerender({ lease: { ...mine }, active: [] });
      await act(() => vi.advanceTimersByTimeAsync(0));
      ports.hasNewerVersion.mockResolvedValue(true);
      await act(() => vi.advanceTimersByTimeAsync(RECHECK_MS));
      await act(() => vi.advanceTimersByTimeAsync(RECHECK_MAX_MS * 2));
      expect(ports.hasNewerVersion).toHaveBeenCalledTimes(1);
    });

    it('asks again after the question about a lapsed hold failed', async () => {
      const { hook, ports } = setup(mine);
      ports.hasNewerVersion.mockResolvedValueOnce(null).mockResolvedValue(false);
      hook.rerender({ lease: { ...mine, regained: 1 }, active: [] });
      await act(() => vi.advanceTimersByTimeAsync(0));
      expect(hook.result.current).toEqual({ locked: false });
      expect(ports.reload).not.toHaveBeenCalled();
      await act(() => vi.advanceTimersByTimeAsync(RECHECK_MS));
      expect(ports.hasNewerVersion).toHaveBeenCalledTimes(2);
    });

    it('forgets which check found it outdated once the writer reloads', async () => {
      const { hook, ports } = setup(theirs, true);
      ports.hasNewerVersion.mockResolvedValueOnce(null).mockResolvedValue(true);
      hook.rerender({ lease: { ...mine }, active: [] });
      await act(() => vi.advanceTimersByTimeAsync(0));
      await act(() => vi.advanceTimersByTimeAsync(RECHECK_MS));
      expect(hook.result.current).toEqual({ locked: true, reason: 'outdated', foundBy: 'recheck' });

      ports.isDirty.mockReturnValue(false);
      hook.rerender({ lease: 'free', active: [] });
      expect(hook.result.current).toEqual({ locked: false });
      ports.isDirty.mockReturnValue(true);
      hook.rerender({ lease: { ...mine }, active: [] });
      await act(() => vi.advanceTimersByTimeAsync(0));
      // Found by the claim's own question this time.
      expect(hook.result.current).toEqual({ locked: true, reason: 'outdated' });
    });

    it('asks again after a claim whose question failed', async () => {
      const { hook, ports } = setup('free', true);
      ports.hasNewerVersion.mockResolvedValueOnce(null).mockResolvedValue(true);
      hook.rerender({ lease: mine, active: [] });
      await act(() => vi.advanceTimersByTimeAsync(0));
      expect(hook.result.current).toEqual({ locked: false });
      await act(() => vi.advanceTimersByTimeAsync(RECHECK_MS));
      expect(ports.hasNewerVersion).toHaveBeenCalledTimes(2);
      expect(hook.result.current).toEqual({ locked: true, reason: 'outdated', foundBy: 'recheck' });
    });

    it('checks typing that began while its catch-up reload was out', async () => {
      const { hook, ports } = setup(theirs);
      ports.reload.mockResolvedValue('superseded');
      hook.rerender({ lease: { ...mine }, active: [] });
      await act(() => vi.advanceTimersByTimeAsync(0));
      ports.isDirty.mockReturnValue(true);
      ports.hasNewerVersion.mockResolvedValue(true);
      await act(() => vi.advanceTimersByTimeAsync(RECHECK_MS));
      expect(hook.result.current).toEqual({ locked: true, reason: 'outdated', foundBy: 'recheck' });
    });

    it('asks nothing again after a catch-up read that answered', async () => {
      const { hook, ports } = setup(theirs);
      hook.rerender({ lease: { ...mine }, active: [] });
      await act(() => vi.advanceTimersByTimeAsync(0));
      ports.isDirty.mockReturnValue(true);
      await act(() => vi.advanceTimersByTimeAsync(RECHECK_MS * 3));
      expect(ports.reload).toHaveBeenCalledTimes(1);
      expect(ports.hasNewerVersion).not.toHaveBeenCalled();
    });

    it('leaves asking again to the read that follows once someone else holds the lease', async () => {
      const { hook, ports } = setup(theirs, true);
      ports.hasNewerVersion.mockResolvedValueOnce(null);
      hook.rerender({ lease: { ...mine }, active: [] });
      await act(() => vi.advanceTimersByTimeAsync(0));
      hook.rerender({ lease: theirs, active: [] });
      await act(() => vi.advanceTimersByTimeAsync(RECHECK_MS * 2));
      expect(ports.hasNewerVersion).toHaveBeenCalledTimes(1);
      expect(hook.result.current).toMatchObject({ locked: true, reason: 'held' });

      // The read on getting it back answers, so nothing is asked again.
      hook.rerender({ lease: { ...mine }, active: [] });
      await act(() => vi.advanceTimersByTimeAsync(0));
      await act(() => vi.advanceTimersByTimeAsync(RECHECK_MS * 3));
      expect(ports.hasNewerVersion).toHaveBeenCalledTimes(2);
      expect(hook.result.current).toEqual({ locked: false });
    });

    it('drops an answer that comes back once someone else holds the lease', async () => {
      const { hook, ports } = setup(theirs, true);
      ports.hasNewerVersion.mockResolvedValueOnce(null);
      hook.rerender({ lease: { ...mine }, active: [] });
      await act(() => vi.advanceTimersByTimeAsync(0));
      let answer!: (newer: boolean | null) => void;
      ports.hasNewerVersion.mockReturnValueOnce(
        new Promise<boolean | null>((resolve) => {
          answer = resolve;
        }),
      );
      await act(() => vi.advanceTimersByTimeAsync(RECHECK_MS));
      hook.rerender({ lease: theirs, active: [] });
      await act(async () => {
        answer(true);
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(hook.result.current).toMatchObject({ locked: true, reason: 'held' });
    });
  });
});
