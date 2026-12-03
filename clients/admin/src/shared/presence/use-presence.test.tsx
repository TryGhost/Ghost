import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APIError, SessionExpiredError } from '@tryghost/admin-x-framework/errors';
import type { PresenceResource } from '@tryghost/admin-x-framework/api/presence';
import { STOP_AFTER_MS } from './activity-poller';
import {
  LEASE_PENDING_MS,
  LEASE_STALE_MS,
  LEASE_WINDOW_MS,
  usePresence,
  usePresenceEnabled,
} from './use-presence';
import { useVisibleResources } from './use-visible-resources';

const mocks = vi.hoisted(() => {
  const poll =
    vi.fn<
      (
        resources: PresenceResource[],
        editing?: PresenceResource,
        lease?: 'hold' | 'take' | 'watch',
      ) => Promise<unknown>
    >();
  const leave = vi.fn<(resource: PresenceResource) => void>();
  // One object, as the real hook memoises its result.
  return { enabled: true, poll, leave, api: { poll, leave } };
});
vi.mock('@tryghost/admin-x-framework/hooks', () => ({
  useFeatureFlag: () => mocks.enabled,
}));
vi.mock('@tryghost/admin-x-framework/api/presence', () => ({
  usePresenceApi: () => mocks.api,
  presenceTabId: () => 'this-tab',
}));
/** The other tabs of the browser: what this tab told them, and a way to speak as one of them. */
const tabs = vi.hoisted(() => {
  const listening = new Set<(signal: unknown) => void>();
  const told: unknown[] = [];
  return { listening, told, say: (signal: unknown) => listening.forEach((hear) => hear(signal)) };
});
vi.mock('./lease-channel', () => ({
  openLeaseChannel: (onSignal: (signal: unknown) => void) => {
    tabs.listening.add(onSignal);
    return {
      post: (signal: unknown) => tabs.told.push(signal),
      close: () => tabs.listening.delete(onSignal),
    };
  },
}));

const resource: PresenceResource = { id: 'a'.repeat(24), type: 'post' };
const other = {
  userId: 'o'.repeat(24),
  resourceType: 'post' as const,
  resourceId: resource.id,
  ts: 0,
};

describe('usePresence', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    mocks.enabled = true;
    mocks.poll.mockReset().mockResolvedValue({ presence: [{ active: [other], serverTime: 0 }] });
    mocks.leave.mockReset();
    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('sends nothing while the flag is off', async () => {
    mocks.enabled = false;
    const observer = vi.fn();
    vi.stubGlobal('IntersectionObserver', observer);
    const hook = renderHook(() => {
      const enabled = usePresenceEnabled();
      useVisibleResources({ current: null }, [resource], enabled);
      return usePresence([resource], resource);
    });
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(observer).not.toHaveBeenCalled();
    expect(mocks.poll).not.toHaveBeenCalled();
    expect(hook.result.current.active).toEqual([]);
    hook.unmount();
  });

  it('heartbeats the edited document and reports the others it gets back', async () => {
    const hook = renderHook(() => usePresence([resource], resource));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(hook.result.current.active).toEqual([other]);
    expect(mocks.poll).toHaveBeenCalledWith([resource], resource, undefined);
    expect(hook.result.current.lease).toBeNull();
    hook.unmount();
  });

  it('polls lists without editing', async () => {
    const hook = renderHook(() => usePresence([resource]));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(mocks.poll).toHaveBeenCalledWith([resource], undefined, undefined);
    hook.unmount();
  });

  it('ignores a malformed response', async () => {
    mocks.poll.mockResolvedValue({
      presence: [{ active: [{ ...other, ts: 'now' }], serverTime: 0 }],
    });
    const hook = renderHook(() => usePresence([resource]));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(hook.result.current.active).toEqual([]);
    hook.unmount();
  });

  it('asks an older backend once, again only after five minutes, and never sends leave', async () => {
    mocks.poll.mockRejectedValue(new APIError(new Response(null, { status: 404 })));
    const hook = renderHook(() => usePresence([resource], resource));
    await act(() => vi.advanceTimersByTimeAsync(120_000));
    expect(mocks.poll).toHaveBeenCalledTimes(1);
    await act(() => vi.advanceTimersByTimeAsync(180_000));
    expect(mocks.poll).toHaveBeenCalledTimes(2);
    hook.unmount();
    expect(mocks.leave).not.toHaveBeenCalled();
  });

  it('treats a 403 that is not an expired session as a missing endpoint', async () => {
    mocks.poll.mockRejectedValue(new APIError(new Response(null, { status: 403 })));
    const hook = renderHook(() => usePresence([resource], resource));
    await act(() => vi.advanceTimersByTimeAsync(120_000));
    expect(mocks.poll).toHaveBeenCalledTimes(1);
    hook.unmount();
    expect(mocks.leave).not.toHaveBeenCalled();
  });

  it('backs off on an expired session and resumes, since the editor re-authenticates in place', async () => {
    // Ghost answers an expired session with a 403, which the framework raises as this error.
    mocks.poll.mockRejectedValueOnce(
      new SessionExpiredError(new Response(null, { status: 403 }), {}),
    );
    const hook = renderHook(() => usePresence([resource], resource));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(hook.result.current.active).toEqual([]);
    await act(() => vi.advanceTimersByTimeAsync(19_999));
    expect(mocks.poll).toHaveBeenCalledTimes(1);
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(mocks.poll).toHaveBeenCalledTimes(2);
    expect(hook.result.current.active).toEqual([other]);
    hook.unmount();
  });

  it('clears and backs off on a server failure, then polls the latest rows', async () => {
    mocks.poll.mockRejectedValueOnce(new APIError(new Response(null, { status: 503 })));
    const hook = renderHook(({ resources }) => usePresence(resources), {
      initialProps: { resources: [resource] },
    });
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(hook.result.current.active).toEqual([]);
    const next = { ...resource, id: 'c'.repeat(24) };
    hook.rerender({ resources: [next] });
    await act(() => vi.advanceTimersByTimeAsync(19_999));
    expect(mocks.poll).toHaveBeenCalledTimes(1);
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(mocks.poll).toHaveBeenCalledTimes(2);
    expect(mocks.poll).toHaveBeenLastCalledWith([next], undefined, undefined);
    hook.unmount();
  });

  it('waits as long as a 429 asks, keeping what it last saw', async () => {
    const tooMany = (headers: Record<string, string>) =>
      new APIError(new Response(null, { status: 429, headers }));
    mocks.poll.mockResolvedValueOnce({ presence: [{ active: [other], serverTime: 0 }] });
    mocks.poll.mockRejectedValueOnce(tooMany({ 'Retry-After': '25' }));
    mocks.poll.mockRejectedValueOnce(tooMany({}));
    const hook = renderHook(() => usePresence([resource], resource));
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(mocks.poll).toHaveBeenCalledTimes(2);
    expect(hook.result.current.active).toEqual([other]);
    // Leaving and coming back to the tab asks nothing while the server's wait runs.
    await act(async () => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: true });
      document.dispatchEvent(new Event('visibilitychange'));
      Object.defineProperty(document, 'hidden', { configurable: true, value: false });
      document.dispatchEvent(new Event('visibilitychange'));
      await vi.advanceTimersByTimeAsync(24_999);
    });
    expect(mocks.poll).toHaveBeenCalledTimes(2);
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(mocks.poll).toHaveBeenCalledTimes(3);
    // Returning to the tab started the streak afresh, so a missing Retry-After waits ten seconds.
    await act(() => vi.advanceTimersByTimeAsync(9_999));
    expect(mocks.poll).toHaveBeenCalledTimes(3);
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(mocks.poll).toHaveBeenCalledTimes(4);
    hook.unmount();
  });

  it('keeps a screen opened during the wait from asking until it has passed', async () => {
    mocks.poll.mockRejectedValueOnce(
      new APIError(new Response(null, { status: 429, headers: { 'Retry-After': '3' } })),
    );
    const list = renderHook(() => usePresence([resource]));
    await act(() => vi.advanceTimersByTimeAsync(0));
    list.unmount();
    const editor = renderHook(() => usePresence([resource], resource));
    await act(() => vi.advanceTimersByTimeAsync(2_999));
    expect(mocks.poll).toHaveBeenCalledTimes(1);
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(mocks.poll).toHaveBeenCalledTimes(2);
    expect(editor.result.current.active).toEqual([other]);
    editor.unmount();
  });

  it('keeps entries for rows outside the current poll until a poll covers them again', async () => {
    mocks.poll.mockImplementation(() =>
      Promise.resolve({ presence: [{ active: [], serverTime: Date.now() }] }),
    );
    mocks.poll.mockResolvedValueOnce({ presence: [{ active: [other], serverTime: 0 }] });
    const hook = renderHook(({ resources }) => usePresence(resources), {
      initialProps: { resources: [resource] },
    });
    await act(() => vi.advanceTimersByTimeAsync(0));
    hook.rerender({ resources: [{ ...resource, id: 'c'.repeat(24) }] });
    await act(() => vi.advanceTimersByTimeAsync(20_000));
    expect(hook.result.current.active).toEqual([other]);
    hook.rerender({ resources: [resource] });
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(hook.result.current.active).toEqual([]);
    hook.unmount();
  });

  it('sends leave and clears when the tab hides, and again when the route unmounts', async () => {
    const hook = renderHook(() => usePresence([resource], resource));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(hook.result.current.active).toEqual([other]);
    act(() => {
      Object.defineProperty(document, 'hidden', { value: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(hook.result.current.active).toEqual([]);
    expect(mocks.leave).toHaveBeenCalledTimes(1);
    expect(mocks.leave).toHaveBeenCalledWith(resource);
    act(() => {
      Object.defineProperty(document, 'hidden', { value: false });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    hook.unmount();
    expect(mocks.leave).toHaveBeenCalledTimes(2);
  });

  it('does not send leave for list polls', async () => {
    const hook = renderHook(() => usePresence([resource]));
    await act(() => vi.advanceTimersByTimeAsync(0));
    hook.unmount();
    expect(mocks.leave).not.toHaveBeenCalled();
  });
});

describe('usePresence lease', () => {
  /** `null` is a server that finds nobody holding the document; no argument is one that keeps no lease. */
  const answer = (lease?: { userId: string; mine: boolean } | null, serverTime = 0) => ({
    presence: [{ active: [], ...(lease === undefined ? {} : { lease }), serverTime }],
  });
  const holder = { userId: 'h'.repeat(24), mine: false };
  const mine = { userId: 'm'.repeat(24), mine: true };
  const withLease = (wants = false) =>
    renderHook(({ wantsLease }) => usePresence([resource], resource, { lease: true, wantsLease }), {
      initialProps: { wantsLease: wants },
    });
  const setHidden = (hidden: boolean) => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: hidden });
    document.dispatchEvent(new Event('visibilitychange'));
  };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    mocks.enabled = true;
    mocks.poll.mockReset().mockResolvedValue(answer(mine));
    mocks.leave.mockReset();
    tabs.told.length = 0;
    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('only watches while it has no work of its own, and reports who holds the document', async () => {
    mocks.poll.mockResolvedValue(answer(holder));
    const hook = withLease();
    expect(hook.result.current.lease).toBe('pending');
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(mocks.poll).toHaveBeenCalledWith([resource], resource, 'watch');
    expect(hook.result.current.lease).toEqual(holder);
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(mocks.poll).toHaveBeenLastCalledWith([resource], resource, 'watch');
    hook.unmount();
  });

  it('reports a document nobody holds as free', async () => {
    mocks.poll.mockResolvedValue(answer(null));
    const hook = withLease();
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(hook.result.current.lease).toBe('free');
    hook.unmount();
  });

  it('asks for the lease at once when its work begins, and keeps asking while it holds it', async () => {
    mocks.poll.mockResolvedValue(answer(null));
    const hook = withLease();
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(mocks.poll).toHaveBeenCalledTimes(1);

    mocks.poll.mockResolvedValue(answer(mine));
    await act(async () => {
      hook.rerender({ wantsLease: true });
      await vi.advanceTimersByTimeAsync(0);
    });
    // Not ten seconds later, with the poll that was due.
    expect(mocks.poll).toHaveBeenCalledTimes(2);
    expect(mocks.poll).toHaveBeenLastCalledWith([resource], resource, 'hold');
    expect(hook.result.current.lease).toEqual(mine);

    // Saved, so nothing of its own is left unsaved: it is still the one editing.
    hook.rerender({ wantsLease: false });
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(mocks.poll).toHaveBeenLastCalledWith([resource], resource, 'hold');
    hook.unmount();
  });

  it('does not ask again each time new work begins while it already holds the lease', async () => {
    const hook = withLease(true);
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(mocks.poll).toHaveBeenCalledTimes(1);
    hook.rerender({ wantsLease: false });
    await act(async () => {
      hook.rerender({ wantsLease: true });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(mocks.poll).toHaveBeenCalledTimes(1);
    hook.unmount();
  });

  it('goes back to watching once it neither holds the lease nor wants it', async () => {
    mocks.poll.mockResolvedValue(answer(holder));
    const hook = withLease(true);
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(mocks.poll).toHaveBeenLastCalledWith([resource], resource, 'hold');
    expect(hook.result.current.lease).toEqual(holder);
    hook.rerender({ wantsLease: false });
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(mocks.poll).toHaveBeenLastCalledWith([resource], resource, 'watch');
    hook.unmount();
  });

  it('gives the lease up at once while released, and asks for it again afterwards', async () => {
    const hook = renderHook(
      ({ releaseLease }) =>
        usePresence([resource], resource, { lease: true, wantsLease: !releaseLease, releaseLease }),
      { initialProps: { releaseLease: false } },
    );
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(mocks.poll).toHaveBeenLastCalledWith([resource], resource, 'hold');

    mocks.poll.mockResolvedValue(answer(null));
    await act(async () => {
      hook.rerender({ releaseLease: true });
      await vi.advanceTimersByTimeAsync(0);
    });
    // Not ten seconds later, with the poll that was due.
    expect(mocks.poll).toHaveBeenCalledTimes(2);
    expect(mocks.poll).toHaveBeenLastCalledWith([resource], resource, 'watch');
    expect(hook.result.current.lease).toBe('free');
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(mocks.poll).toHaveBeenLastCalledWith([resource], resource, 'watch');

    mocks.poll.mockResolvedValue(answer(mine));
    await act(async () => {
      hook.rerender({ releaseLease: false });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(mocks.poll).toHaveBeenLastCalledWith([resource], resource, 'hold');
    hook.unmount();
  });

  it('follows a hold still in flight with the release', async () => {
    let answerHold!: (value: unknown) => void;
    mocks.poll.mockResolvedValueOnce(answer(null)).mockReturnValueOnce(
      new Promise((resolve) => {
        answerHold = resolve;
      }),
    );
    const hook = renderHook(
      ({ wantsLease, releaseLease }) =>
        usePresence([resource], resource, { lease: true, wantsLease, releaseLease }),
      { initialProps: { wantsLease: false, releaseLease: false } },
    );
    await act(() => vi.advanceTimersByTimeAsync(0));
    await act(async () => {
      hook.rerender({ wantsLease: true, releaseLease: false });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(mocks.poll).toHaveBeenLastCalledWith([resource], resource, 'hold');

    mocks.poll.mockResolvedValue(answer(null));
    hook.rerender({ wantsLease: true, releaseLease: true });
    await act(async () => {
      answerHold(answer(mine));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(mocks.poll).toHaveBeenCalledTimes(3);
    expect(mocks.poll).toHaveBeenLastCalledWith([resource], resource, 'watch');
    hook.unmount();
  });

  it('asks about no lease, and reports none, unless the caller follows one', async () => {
    const hook = renderHook(() => usePresence([resource], resource, { lease: false }));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(mocks.poll).toHaveBeenCalledWith([resource], resource, undefined);
    expect(hook.result.current.lease).toBeNull();
    hook.unmount();
  });

  it('keeps its place while the tab is hidden, and asks at once on return', async () => {
    const hook = withLease(true);
    await act(() => vi.advanceTimersByTimeAsync(0));
    act(() => setHidden(true));
    expect(mocks.leave).not.toHaveBeenCalled();
    expect(hook.result.current.lease).toEqual(mine);
    await act(() => vi.advanceTimersByTimeAsync(40_000));
    expect(mocks.poll).toHaveBeenCalledTimes(3);
    mocks.poll.mockResolvedValue(answer(holder));
    await act(async () => {
      setHidden(false);
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(mocks.poll).toHaveBeenCalledTimes(4);
    expect(hook.result.current.lease).toEqual(holder);
    hook.unmount();
    expect(mocks.leave).toHaveBeenCalledTimes(1);
  });

  it('takes over with the next poll, sent at once, then goes back to holding', async () => {
    mocks.poll.mockResolvedValue(answer(holder));
    const hook = withLease();
    await act(() => vi.advanceTimersByTimeAsync(0));
    mocks.poll.mockResolvedValue(answer(mine, 5_000));
    await act(async () => {
      hook.result.current.takeOver();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(mocks.poll).toHaveBeenLastCalledWith([resource], resource, 'take');
    expect(hook.result.current.lease).toEqual({ ...mine, takenAt: 5_000 });
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(mocks.poll).toHaveBeenLastCalledWith([resource], resource, 'hold');
    expect(hook.result.current.lease).toEqual({ ...mine, takenAt: 5_000 });
    hook.unmount();
  });

  it('holds, rather than takes over, a lease that comes back after a spell with none', async () => {
    mocks.poll.mockResolvedValue(answer(holder));
    const hook = withLease();
    await act(() => vi.advanceTimersByTimeAsync(0));
    mocks.poll.mockResolvedValue(answer(mine, 5_000));
    await act(async () => {
      hook.result.current.takeOver();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(hook.result.current.lease).toEqual({ ...mine, takenAt: 5_000 });

    mocks.poll.mockRejectedValue(new APIError(new Response(null, { status: 503 })));
    await act(() => vi.advanceTimersByTimeAsync(10_000 + LEASE_STALE_MS));
    expect(hook.result.current.lease).toBeNull();
    mocks.poll.mockResolvedValue(answer(mine));
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(hook.result.current.lease).toEqual(mine);
    hook.unmount();
  });

  it('holds, rather than takes over, a lease it asks for again after idleness', async () => {
    mocks.poll.mockResolvedValue(answer(holder));
    const hook = withLease(true);
    await act(() => vi.advanceTimersByTimeAsync(0));
    mocks.poll.mockResolvedValue(answer(mine, 5_000));
    await act(async () => {
      hook.result.current.takeOver();
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(() => vi.advanceTimersByTimeAsync(31 * 60_000));
    expect(hook.result.current.lease).toBe('pending');
    mocks.poll.mockResolvedValue(answer(mine));
    await act(async () => {
      document.dispatchEvent(new Event('keydown'));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(mocks.poll).toHaveBeenLastCalledWith([resource], resource, 'hold');
    expect(hook.result.current.lease).toEqual(mine);
    hook.unmount();
  });

  describe('after its polls stop', () => {
    /** A laptop asleep: the clock moves on and no timer fires until it wakes. */
    const sleep = (ms: number) => vi.setSystemTime(Date.now() + ms);
    const wake = async () => {
      await act(async () => {
        setHidden(false);
        await vi.advanceTimersByTimeAsync(0);
      });
    };

    it('says the lease was given back when its hold may have lapsed meanwhile', async () => {
      const hook = withLease(true);
      await act(() => vi.advanceTimersByTimeAsync(0));
      expect(hook.result.current.lease).toEqual(mine);

      sleep(LEASE_WINDOW_MS + 1_000);
      await wake();
      expect(mocks.poll).toHaveBeenLastCalledWith([resource], resource, 'hold');
      expect(hook.result.current.lease).toEqual({ ...mine, regained: 1 });
      await act(() => vi.advanceTimersByTimeAsync(10_000));
      expect(hook.result.current.lease).toEqual({ ...mine, regained: 1 });
      hook.unmount();
    });

    it('says nothing after a gap no longer than the lease window, or at the usual pace', async () => {
      const hook = withLease(true);
      await act(() => vi.advanceTimersByTimeAsync(0));
      sleep(LEASE_WINDOW_MS);
      await wake();
      expect(hook.result.current.lease).toEqual(mine);

      act(() => setHidden(true));
      await act(() => vi.advanceTimersByTimeAsync(10 * 60_000));
      expect(hook.result.current.lease).toEqual(mine);
      hook.unmount();
    });

    it('counts the gap from when the last answered poll was sent, not when it was answered', async () => {
      const hook = withLease(true);
      await act(() => vi.advanceTimersByTimeAsync(0));
      // The next poll, sent ten seconds on, is answered twenty seconds after that.
      mocks.poll.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            setTimeout(() => resolve(answer(mine)), 20_000);
          }),
      );
      await act(() => vi.advanceTimersByTimeAsync(30_000));
      expect(mocks.poll).toHaveBeenCalledTimes(2);
      expect(hook.result.current.lease).toEqual(mine);

      // Past the window since that poll was sent, not since it was answered.
      sleep(LEASE_WINDOW_MS - 10_000);
      await wake();
      expect(hook.result.current.lease).toEqual({ ...mine, regained: 1 });
      hook.unmount();
    });

    it('says so once when a poll sent before the sleep is answered after it', async () => {
      const hook = withLease(true);
      await act(() => vi.advanceTimersByTimeAsync(0));
      mocks.poll.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            setTimeout(() => resolve(answer(mine)), 1_000);
          }),
      );
      await act(() => vi.advanceTimersByTimeAsync(10_000));
      expect(mocks.poll).toHaveBeenCalledTimes(2);

      // The lid closes with that poll out; its answer is handled on waking.
      sleep(LEASE_WINDOW_MS + 60_000);
      await wake();
      // The poll out answers, then the one asked for on waking follows it.
      await act(() => vi.advanceTimersByTimeAsync(1_000));
      await act(() => vi.advanceTimersByTimeAsync(1_000));
      expect(mocks.poll).toHaveBeenCalledTimes(3);
      expect(hook.result.current.lease).toEqual({ ...mine, regained: 1 });
      await act(() => vi.advanceTimersByTimeAsync(30_000));
      expect(hook.result.current.lease).toEqual({ ...mine, regained: 1 });
      hook.unmount();
    });

    it('drops a takeover’s wait once the hold has lapsed', async () => {
      mocks.poll.mockResolvedValue(answer(holder));
      const hook = withLease(true);
      await act(() => vi.advanceTimersByTimeAsync(0));
      mocks.poll.mockResolvedValue(answer(mine, 5_000));
      await act(async () => {
        hook.result.current.takeOver();
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(hook.result.current.lease).toEqual({ ...mine, takenAt: 5_000 });

      sleep(LEASE_WINDOW_MS + 1_000);
      await wake();
      expect(hook.result.current.lease).toEqual({ ...mine, regained: 1 });
      hook.unmount();
    });

    it('says so when the tab wakes before its idle stop', async () => {
      const hook = withLease(true);
      await act(() => vi.advanceTimersByTimeAsync(0));
      sleep(31 * 60_000);
      await wake();
      expect(mocks.poll).toHaveBeenLastCalledWith([resource], resource, 'hold');
      expect(hook.result.current.lease).toEqual({ ...mine, regained: 1 });
      hook.unmount();
    });

    it('stops for idleness when a poll falls due first, and polls again on input', async () => {
      const hook = withLease(true);
      await act(() => vi.advanceTimersByTimeAsync(0));
      sleep(31 * 60_000);
      await act(() => vi.advanceTimersByTimeAsync(10_000));
      expect(hook.result.current.lease).toBe('pending');
      await act(async () => {
        document.dispatchEvent(new Event('keydown'));
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(mocks.poll).toHaveBeenCalledTimes(2);
      expect(mocks.poll).toHaveBeenLastCalledWith([resource], resource, 'hold');
      expect(hook.result.current.lease).toEqual(mine);
      hook.unmount();
    });

    it('waits for a new answer instead when the idle stop comes first', async () => {
      const hook = withLease(true);
      await act(() => vi.advanceTimersByTimeAsync(STOP_AFTER_MS - 31_000));
      // The last poll answers late, so the next falls due after the idle stop.
      mocks.poll.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            setTimeout(() => resolve(answer(mine)), 5_000);
          }),
      );
      await act(() => vi.advanceTimersByTimeAsync(30_000));
      const polls = mocks.poll.mock.calls.length;
      // Asleep with the idle stop due in a second, before the next poll.
      sleep(31 * 60_000);
      await act(() => vi.advanceTimersByTimeAsync(1_000));
      expect(mocks.poll).toHaveBeenCalledTimes(polls);
      expect(hook.result.current.lease).toBe('pending');
      await act(async () => {
        document.dispatchEvent(new Event('keydown'));
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(mocks.poll).toHaveBeenLastCalledWith([resource], resource, 'hold');
      expect(hook.result.current.lease).toEqual(mine);
      hook.unmount();
    });
  });

  it('keeps a takeover through a page restored from the back/forward cache', async () => {
    mocks.poll.mockResolvedValue(answer(holder));
    const hook = withLease(true);
    await act(() => vi.advanceTimersByTimeAsync(0));
    mocks.poll.mockResolvedValue(answer(mine, 5_000));
    await act(async () => {
      hook.result.current.takeOver();
      await vi.advanceTimersByTimeAsync(0);
    });
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    expect(hook.result.current.lease).toBe('pending');
    mocks.poll.mockResolvedValue(answer(mine));
    await act(async () => {
      window.dispatchEvent(new Event('pageshow'));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(hook.result.current.lease).toEqual({ ...mine, takenAt: 5_000 });
    hook.unmount();
  });

  describe('between tabs of one browser', () => {
    const LEASE = `post:${resource.id}`;
    const takeOver = async () => {
      mocks.poll.mockResolvedValue(answer(holder));
      const hook = withLease();
      await act(() => vi.advanceTimersByTimeAsync(0));
      mocks.poll.mockResolvedValue(answer(mine, 5_000));
      await act(async () => {
        hook.result.current.takeOver();
        await vi.advanceTimersByTimeAsync(0);
      });
      return hook;
    };
    const hears = (signal: object) =>
      act(async () => {
        tabs.say({ lease: LEASE, ...signal });
        await vi.advanceTimersByTimeAsync(0);
      });

    it('tells the other tabs once it has taken the lease over, and not before', async () => {
      mocks.poll.mockResolvedValue(answer(holder));
      const hook = withLease(true);
      await act(() => vi.advanceTimersByTimeAsync(0));
      expect(tabs.told).toEqual([]);
      hook.unmount();

      (await takeOver()).unmount();
      expect(tabs.told).toEqual([{ type: 'taken', lease: LEASE, from: 'this-tab' }]);
    });

    it('learns that the tab it took the lease from knows, from that tab’s answer to it', async () => {
      const hook = await takeOver();
      await hears({ type: 'heard', from: 'old-tab', to: 'some-other-tab' });
      expect(hook.result.current.lease).toEqual({ ...mine, takenAt: 5_000 });

      await hears({ type: 'heard', from: 'old-tab', to: 'this-tab' });
      expect(hook.result.current.lease).toEqual({ ...mine, takenAt: 5_000, heard: true });
      await act(() => vi.advanceTimersByTimeAsync(10_000));
      expect(hook.result.current.lease).toEqual({ ...mine, takenAt: 5_000, heard: true });
      hook.unmount();
    });

    it('asks at once when another tab says it took the lease, and answers once it reads that it lost it', async () => {
      const hook = withLease(true);
      await act(() => vi.advanceTimersByTimeAsync(0));
      expect(mocks.poll).toHaveBeenCalledTimes(1);

      mocks.poll.mockResolvedValue(answer(holder));
      await hears({ type: 'taken', from: 'new-tab' });
      expect(mocks.poll).toHaveBeenCalledTimes(2);
      expect(hook.result.current.lease).toEqual(holder);
      expect(tabs.told).toEqual([{ type: 'heard', lease: LEASE, from: 'this-tab', to: 'new-tab' }]);
      hook.unmount();
    });

    it('holds its answer while its own poll still says it holds the lease', async () => {
      const hook = withLease(true);
      await act(() => vi.advanceTimersByTimeAsync(0));
      // Its poll was answered before the takeover landed.
      await hears({ type: 'taken', from: 'new-tab' });
      expect(tabs.told).toEqual([]);

      mocks.poll.mockResolvedValue(answer(holder));
      await act(() => vi.advanceTimersByTimeAsync(10_000));
      expect(tabs.told).toEqual([{ type: 'heard', lease: LEASE, from: 'this-tab', to: 'new-tab' }]);
      hook.unmount();
    });

    it('does not answer for the holder when it was only watching', async () => {
      mocks.poll.mockResolvedValue(answer(holder));
      const hook = withLease();
      await act(() => vi.advanceTimersByTimeAsync(0));
      await hears({ type: 'taken', from: 'new-tab' });
      // It asks, to show the new holder at once, and has nothing to say.
      expect(mocks.poll).toHaveBeenCalledTimes(2);
      expect(tabs.told).toEqual([]);
      hook.unmount();
    });

    it('takes no notice of another document’s takeover', async () => {
      const hook = withLease(true);
      await act(() => vi.advanceTimersByTimeAsync(0));
      await hears({ type: 'taken', lease: `post:${'b'.repeat(24)}`, from: 'new-tab' });
      expect(mocks.poll).toHaveBeenCalledTimes(1);
      hook.unmount();
    });
  });

  it('opens for editing when the first answer does not come', async () => {
    mocks.poll.mockRejectedValue(new APIError(new Response(null, { status: 503 })));
    const hook = withLease();
    await act(() => vi.advanceTimersByTimeAsync(LEASE_PENDING_MS - 1));
    expect(hook.result.current.lease).toBe('pending');
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(hook.result.current.lease).toBeNull();
    hook.unmount();
  });

  it('opens for editing when every first answer is refused for its rate', async () => {
    mocks.poll.mockRejectedValue(
      new APIError(new Response(null, { status: 429, headers: { 'Retry-After': '10' } })),
    );
    const hook = withLease();
    await act(() => vi.advanceTimersByTimeAsync(LEASE_PENDING_MS - 1));
    expect(hook.result.current.lease).toBe('pending');
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(hook.result.current.lease).toBeNull();
    // The wait is kept for the whole tab; an answered poll ends it for the tests after this one.
    mocks.poll.mockResolvedValue(answer(holder));
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(hook.result.current.lease).toEqual(holder);
    hook.unmount();
  });

  it('drops an answer that only 429s have followed for a minute', async () => {
    mocks.poll.mockResolvedValueOnce(answer(holder));
    mocks.poll.mockRejectedValue(
      new APIError(new Response(null, { status: 429, headers: { 'Retry-After': '10' } })),
    );
    const hook = withLease();
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(hook.result.current.lease).toEqual(holder);
    await act(() => vi.advanceTimersByTimeAsync(LEASE_STALE_MS));
    expect(hook.result.current.lease).toBeNull();
    // Idle by now, so the next poll is on the 30 s cadence.
    mocks.poll.mockResolvedValue(answer(holder));
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(hook.result.current.lease).toEqual(holder);
    hook.unmount();
  });

  it('takes over once a wait without Retry-After has passed', async () => {
    mocks.poll.mockResolvedValueOnce(answer(holder));
    mocks.poll.mockRejectedValueOnce(new APIError(new Response(null, { status: 429 })));
    const hook = withLease();
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(mocks.poll).toHaveBeenCalledTimes(2);
    mocks.poll.mockResolvedValue(answer(mine, 20_000));
    await act(async () => {
      hook.result.current.takeOver();
      await vi.advanceTimersByTimeAsync(9_999);
    });
    expect(mocks.poll).toHaveBeenCalledTimes(2);
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(mocks.poll).toHaveBeenCalledTimes(3);
    expect(mocks.poll).toHaveBeenLastCalledWith([resource], resource, 'take');
    expect(hook.result.current.lease).toEqual({ ...mine, takenAt: 20_000 });
    hook.unmount();
  });

  it('keeps the last answer through a short failure and drops it after a long one', async () => {
    mocks.poll.mockResolvedValueOnce(answer(holder));
    mocks.poll.mockRejectedValue(new APIError(new Response(null, { status: 503 })));
    const hook = withLease();
    await act(() => vi.advanceTimersByTimeAsync(0));
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(hook.result.current.lease).toEqual(holder);
    await act(() => vi.advanceTimersByTimeAsync(LEASE_STALE_MS));
    expect(hook.result.current.lease).toBeNull();
    mocks.poll.mockResolvedValue(answer(holder));
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(hook.result.current.lease).toEqual(holder);
    hook.unmount();
  });

  it('stops asking a server that refuses the field, and keeps presence going', async () => {
    mocks.poll.mockRejectedValueOnce(new APIError(new Response(null, { status: 422 })));
    mocks.poll.mockResolvedValue({ presence: [{ active: [other], serverTime: 0 }] });
    const hook = withLease();
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(mocks.poll.mock.calls.map((call) => call[2])).toEqual(['watch', undefined]);
    expect(hook.result.current.lease).toBeNull();
    expect(hook.result.current.active).toEqual([other]);
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(mocks.poll).toHaveBeenLastCalledWith([resource], resource, undefined);
    hook.unmount();
  });

  it('goes on reporting no lease after idleness when the server has refused the field', async () => {
    mocks.poll.mockRejectedValueOnce(new APIError(new Response(null, { status: 422 })));
    mocks.poll.mockResolvedValue({ presence: [{ active: [other], serverTime: 0 }] });
    const hook = withLease();
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(hook.result.current.lease).toBeNull();

    // No answer about the lease will ever come, so there is none to wait for.
    await act(() => vi.advanceTimersByTimeAsync(31 * 60_000));
    expect(mocks.leave).toHaveBeenCalledTimes(1);
    expect(hook.result.current.lease).toBeNull();
    await act(async () => {
      document.dispatchEvent(new Event('keydown'));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(mocks.poll).toHaveBeenLastCalledWith([resource], resource, undefined);
    expect(hook.result.current.lease).toBeNull();
    hook.unmount();
  });

  describe('told to an observer', () => {
    const observed = (lease = true) => {
      const observer = { polled: vi.fn(), failedOpen: vi.fn() };
      const hook = renderHook(() => usePresence([resource], resource, { lease, observer }));
      return { hook, observer };
    };

    it.each([
      ['answers', () => Promise.resolve(answer(mine))],
      ['fails', () => Promise.reject(new APIError(new Response(null, { status: 503 })))],
      [
        'refuses the lease field',
        () => Promise.reject(new APIError(new Response(null, { status: 422 }))),
      ],
    ])('tells nothing of a poll that %s after the editor closed', async (_, settle) => {
      let finish!: () => void;
      mocks.poll.mockReturnValueOnce(
        new Promise((resolve, reject) => {
          finish = () => void settle().then(resolve, reject);
        }),
      );
      mocks.poll.mockResolvedValue(answer());
      const { hook, observer } = observed();
      await act(() => vi.advanceTimersByTimeAsync(0));
      hook.unmount();
      await act(async () => {
        finish();
        await vi.advanceTimersByTimeAsync(0);
      });
      // Nor later, from a fail-open it would otherwise have set going.
      await act(() => vi.advanceTimersByTimeAsync(LEASE_STALE_MS));
      expect(observer.polled).not.toHaveBeenCalled();
      expect(observer.failedOpen).not.toHaveBeenCalled();
    });

    it('hears of a first poll held back by a refusal, before the lease fails open', async () => {
      mocks.poll.mockRejectedValueOnce(
        new APIError(new Response(null, { status: 429, headers: { 'Retry-After': '10' } })),
      );
      const list = renderHook(() => usePresence([resource]));
      await act(() => vi.advanceTimersByTimeAsync(0));
      list.unmount();
      mocks.poll.mockResolvedValue(answer(mine));
      const { hook, observer } = observed();
      await act(() => vi.advanceTimersByTimeAsync(LEASE_PENDING_MS));
      expect(observer.polled).toHaveBeenCalledExactlyOnceWith(429);
      expect(observer.failedOpen).toHaveBeenCalledExactlyOnceWith('first_answer');
      // The wait ends with an answered poll, which also clears it for the tests after this one.
      await act(() => vi.advanceTimersByTimeAsync(10_000));
      expect(hook.result.current.lease).toEqual(mine);
      hook.unmount();
    });

    it('hears each poll’s status, with 0 when nothing answered', async () => {
      mocks.poll
        .mockResolvedValueOnce(answer(mine))
        .mockRejectedValueOnce(new APIError(new Response(null, { status: 503 })))
        .mockRejectedValueOnce(new TypeError('Failed to fetch'));
      const { hook, observer } = observed();
      await act(() => vi.advanceTimersByTimeAsync(0));
      await act(() => vi.advanceTimersByTimeAsync(10_000));
      await act(() => vi.advanceTimersByTimeAsync(20_000));
      expect(observer.polled.mock.calls).toEqual([[200], [503], [0]]);
      hook.unmount();
    });

    it('hears nothing about a poll that does not follow a lease', async () => {
      const { hook, observer } = observed(false);
      await act(() => vi.advanceTimersByTimeAsync(0));
      expect(mocks.poll).toHaveBeenCalled();
      expect(observer.polled).not.toHaveBeenCalled();
      hook.unmount();
    });

    it('hears that the lease failed open when the first answer does not come', async () => {
      mocks.poll.mockRejectedValue(new APIError(new Response(null, { status: 503 })));
      const { hook, observer } = observed();
      await act(() => vi.advanceTimersByTimeAsync(LEASE_PENDING_MS));
      expect(observer.failedOpen).toHaveBeenCalledExactlyOnceWith('first_answer');
      hook.unmount();
    });

    it('hears that the lease failed open when answers stop', async () => {
      mocks.poll.mockResolvedValueOnce(answer(holder));
      mocks.poll.mockRejectedValue(new APIError(new Response(null, { status: 503 })));
      const { hook, observer } = observed();
      await act(() => vi.advanceTimersByTimeAsync(0));
      await act(() => vi.advanceTimersByTimeAsync(10_000 + LEASE_STALE_MS));
      expect(observer.failedOpen).toHaveBeenCalledExactlyOnceWith('stale');
      hook.unmount();
    });

    it('hears that the lease failed open when the endpoint is missing', async () => {
      mocks.poll.mockRejectedValue(new APIError(new Response(null, { status: 404 })));
      const { hook, observer } = observed();
      // Past the first-answer wait, which a missing endpoint must not also report.
      await act(() => vi.advanceTimersByTimeAsync(LEASE_PENDING_MS + 1));
      expect(observer.polled).toHaveBeenCalledExactlyOnceWith(404);
      expect(observer.failedOpen).toHaveBeenCalledExactlyOnceWith('unsupported');
      hook.unmount();
    });

    it('hears that the lease failed open when the server refuses the field', async () => {
      mocks.poll.mockRejectedValueOnce(new APIError(new Response(null, { status: 422 })));
      mocks.poll.mockResolvedValue({ presence: [{ active: [], serverTime: 0 }] });
      const { hook, observer } = observed();
      await act(() => vi.advanceTimersByTimeAsync(0));
      expect(observer.failedOpen).toHaveBeenCalledExactlyOnceWith('lease_field_422');
      // Polls that no longer ask about the lease are not reported.
      await act(() => vi.advanceTimersByTimeAsync(10_000));
      expect(observer.polled.mock.calls).toEqual([[422]]);
      // Nor is the endpoint going away afterwards: the lease had already failed open.
      mocks.poll.mockRejectedValue(new APIError(new Response(null, { status: 404 })));
      await act(() => vi.advanceTimersByTimeAsync(10_000));
      expect(observer.failedOpen).toHaveBeenCalledTimes(1);
      hook.unmount();
    });

    it('tells an observer nothing while the lease is not followed', async () => {
      mocks.poll.mockRejectedValue(new APIError(new Response(null, { status: 404 })));
      const { hook, observer } = observed(false);
      await act(() => vi.advanceTimersByTimeAsync(LEASE_PENDING_MS + 1));
      expect(observer.failedOpen).not.toHaveBeenCalled();
      hook.unmount();
    });
  });

  it('reports no lease when the server keeps none, and waits again once polling stops for idleness', async () => {
    mocks.poll.mockResolvedValue(answer());
    const hook = withLease();
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(hook.result.current.lease).toBeNull();
    mocks.poll.mockResolvedValue(answer(mine));
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(hook.result.current.lease).toEqual(mine);
    await act(() => vi.advanceTimersByTimeAsync(31 * 60_000));
    expect(mocks.leave).toHaveBeenCalledTimes(1);
    expect(hook.result.current.lease).toBe('pending');
    await act(async () => {
      document.dispatchEvent(new Event('keydown'));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(hook.result.current.lease).toEqual(mine);
    hook.unmount();
  });
});
