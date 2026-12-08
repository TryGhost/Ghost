import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  IDLE_INTERVAL_MS,
  UNSUPPORTED_RETRY_MS,
  startActivityPoller,
  type PauseReason,
} from './activity-poller';

function setHidden(hidden: boolean) {
  Object.defineProperty(document, 'hidden', { configurable: true, value: hidden });
}

describe('activity poller', () => {
  let stop: (() => void) | undefined;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    setHidden(false);
  });
  afterEach(() => {
    stop?.();
    stop = undefined;
    vi.useRealTimers();
  });

  it('polls every 10 s with input, every 30 s without, and stops after 30 idle minutes', async () => {
    const poll = vi.fn().mockResolvedValue(true);
    const onPause = vi.fn<(reason: PauseReason) => void>();
    ({ stop } = startActivityPoller({ poll, onPause }));
    expect(poll).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(poll).toHaveBeenCalledTimes(7);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(poll).toHaveBeenCalledTimes(11);
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    const atStop = poll.mock.calls.length;
    expect(onPause).toHaveBeenCalledWith('idle');
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(poll).toHaveBeenCalledTimes(atStop);
    document.dispatchEvent(new Event('keydown'));
    expect(poll).toHaveBeenCalledTimes(atStop + 1);
  });

  it('stops for idleness when a poll falls due late, after a sleep, and polls again on input', async () => {
    const poll = vi.fn().mockResolvedValue(true);
    const onPause = vi.fn<(reason: PauseReason) => void>();
    ({ stop } = startActivityPoller({ poll, onPause }));
    await vi.advanceTimersByTimeAsync(0);
    // Asleep: the clock moves on and no timer fires until it wakes.
    vi.setSystemTime(Date.now() + 31 * 60_000);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(onPause).toHaveBeenCalledExactlyOnceWith('idle');
    expect(poll).toHaveBeenCalledTimes(1);
    document.dispatchEvent(new Event('keydown'));
    expect(poll).toHaveBeenCalledTimes(2);
  });

  it('stops for idleness when a poll out across a sleep answers after it, and polls again on input', async () => {
    const poll = vi.fn().mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          setTimeout(() => resolve(true), 1_000);
        }),
    );
    const onPause = vi.fn<(reason: PauseReason) => void>();
    ({ stop } = startActivityPoller({ poll, onPause }));
    vi.setSystemTime(Date.now() + 31 * 60_000);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(onPause).toHaveBeenCalledExactlyOnceWith('idle');
    poll.mockResolvedValue(true);
    document.dispatchEvent(new Event('keydown'));
    expect(poll).toHaveBeenCalledTimes(2);
  });

  it('returns to the 10 s cadence once the pending idle interval has run', async () => {
    const poll = vi.fn().mockResolvedValue(true);
    ({ stop } = startActivityPoller({ poll, onPause: vi.fn() }));
    await vi.advanceTimersByTimeAsync(90_000);
    expect(poll).toHaveBeenCalledTimes(8);
    document.dispatchEvent(new Event('pointerdown'));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(poll).toHaveBeenCalledTimes(9);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(poll).toHaveBeenCalledTimes(11);
  });

  it('makes no requests while hidden, pauses on hide and resumes at once when visible', async () => {
    setHidden(true);
    const poll = vi.fn().mockResolvedValue(true);
    const onPause = vi.fn<(reason: PauseReason) => void>();
    ({ stop } = startActivityPoller({ poll, onPause }));
    await vi.advanceTimersByTimeAsync(120_000);
    expect(poll).not.toHaveBeenCalled();
    setHidden(false);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(poll).toHaveBeenCalledTimes(1);
    setHidden(true);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(onPause).toHaveBeenCalledWith('hidden');
    await vi.advanceTimersByTimeAsync(120_000);
    expect(poll).toHaveBeenCalledTimes(1);
  });

  it('backs off exponentially on failure, up to a minute, and recovers on success', async () => {
    const poll = vi
      .fn()
      .mockRejectedValueOnce(new Error('503'))
      .mockRejectedValueOnce(new Error('503'))
      .mockRejectedValueOnce(new Error('503'))
      .mockResolvedValue(true);
    ({ stop } = startActivityPoller({ poll, onPause: vi.fn() }));
    await vi.advanceTimersByTimeAsync(19_999);
    expect(poll).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(poll).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(40_000);
    expect(poll).toHaveBeenCalledTimes(3);
    // Idle cadence by now: 30 s × 2^3 is capped at 60 s.
    await vi.advanceTimersByTimeAsync(60_000);
    expect(poll).toHaveBeenCalledTimes(4);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(poll).toHaveBeenCalledTimes(5);
  });

  it('pauses when the endpoint is missing and asks again only after five minutes', async () => {
    const poll = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
    const onPause = vi.fn<(reason: PauseReason) => void>();
    ({ stop } = startActivityPoller({ poll, onPause }));
    await vi.advanceTimersByTimeAsync(0);
    expect(onPause).toHaveBeenCalledWith('unsupported');
    document.dispatchEvent(new Event('keydown'));
    await vi.advanceTimersByTimeAsync(UNSUPPORTED_RETRY_MS - 1);
    expect(poll).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(poll).toHaveBeenCalledTimes(2);
    // Served now, so the normal cadence is back; the last input was five minutes ago.
    await vi.advanceTimersByTimeAsync(IDLE_INTERVAL_MS);
    expect(poll).toHaveBeenCalledTimes(3);
  });

  it('does not ask a missing endpoint again while the tab is hidden, and asks on return', async () => {
    const poll = vi.fn().mockResolvedValue(false);
    ({ stop } = startActivityPoller({ poll, onPause: vi.fn() }));
    await vi.advanceTimersByTimeAsync(0);
    setHidden(true);
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(UNSUPPORTED_RETRY_MS * 2);
    expect(poll).toHaveBeenCalledTimes(1);
    setHidden(false);
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(0);
    expect(poll).toHaveBeenCalledTimes(2);
  });

  it('ignores a late response after hiding and never overlaps requests', async () => {
    let finish!: (value: boolean) => void;
    let isCurrent!: () => boolean;
    const poll = vi.fn((current: () => boolean) => {
      isCurrent = current;
      return new Promise<boolean>((resolve) => {
        finish = resolve;
      });
    });
    ({ stop } = startActivityPoller({ poll, onPause: vi.fn() }));
    await vi.advanceTimersByTimeAsync(20_000);
    expect(poll).toHaveBeenCalledTimes(1);
    setHidden(true);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(isCurrent()).toBe(false);
    setHidden(false);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(poll).toHaveBeenCalledTimes(1);
    expect(isCurrent()).toBe(false);
    finish(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(poll).toHaveBeenCalledTimes(2);
  });

  it('keeps polling at the idle cadence while hidden when asked to, and at once on return', async () => {
    const poll = vi.fn().mockResolvedValue(true);
    const onPause = vi.fn<(reason: PauseReason) => void>();
    ({ stop } = startActivityPoller({ poll, onPause, keepAliveWhileHidden: true }));
    await vi.advanceTimersByTimeAsync(0);
    expect(poll).toHaveBeenCalledTimes(1);
    setHidden(true);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(onPause).not.toHaveBeenCalled();
    // The poll already due runs on the active interval; every one after it waits the idle one.
    await vi.advanceTimersByTimeAsync(10_000 + 2 * IDLE_INTERVAL_MS);
    expect(poll).toHaveBeenCalledTimes(4);
    setHidden(false);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(poll).toHaveBeenCalledTimes(5);
  });

  it('still stops a hidden tab after 30 idle minutes', async () => {
    const poll = vi.fn().mockResolvedValue(true);
    const onPause = vi.fn<(reason: PauseReason) => void>();
    ({ stop } = startActivityPoller({ poll, onPause, keepAliveWhileHidden: true }));
    setHidden(true);
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(31 * 60_000);
    expect(onPause).toHaveBeenCalledWith('idle');
    const atStop = poll.mock.calls.length;
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(poll).toHaveBeenCalledTimes(atStop);
  });

  it('gives its place up when the page is closed or reloaded, and polls again if it comes back', async () => {
    const poll = vi.fn().mockResolvedValue(true);
    const onPause = vi.fn<(reason: PauseReason) => void>();
    ({ stop } = startActivityPoller({ poll, onPause, keepAliveWhileHidden: true }));
    await vi.advanceTimersByTimeAsync(0);
    expect(poll).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event('pagehide'));
    expect(onPause).toHaveBeenCalledExactlyOnceWith('hidden');
    await vi.advanceTimersByTimeAsync(IDLE_INTERVAL_MS);
    expect(poll).toHaveBeenCalledTimes(1);
    // The back/forward cache can bring the same page back.
    window.dispatchEvent(new Event('pageshow'));
    expect(poll).toHaveBeenCalledTimes(2);
  });

  it('polls at once when asked, and straight after a request in flight', async () => {
    let finish: (served: boolean) => void = () => undefined;
    const poll = vi.fn().mockResolvedValue(true);
    const poller = startActivityPoller({ poll, onPause: vi.fn() });
    ({ stop } = poller);
    await vi.advanceTimersByTimeAsync(1_000);
    poller.pollNow();
    expect(poll).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(0);

    poll.mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          finish = resolve;
        }),
    );
    poller.pollNow();
    poller.pollNow();
    expect(poll).toHaveBeenCalledTimes(3);
    finish(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(poll).toHaveBeenCalledTimes(4);
    // Back on the ordinary interval afterwards.
    await vi.advanceTimersByTimeAsync(9_999);
    expect(poll).toHaveBeenCalledTimes(4);
    await vi.advanceTimersByTimeAsync(1);
    expect(poll).toHaveBeenCalledTimes(5);
  });

  it('sends nothing before the wait a rate limit asks for, however it is asked to poll', async () => {
    const poll = vi.fn().mockResolvedValueOnce({ retryAfterMs: 15_000 }).mockResolvedValue(true);
    const poller = startActivityPoller({ poll, onPause: vi.fn() });
    ({ stop } = poller);
    await vi.advanceTimersByTimeAsync(0);
    expect(poll).toHaveBeenCalledTimes(1);
    poller.pollNow();
    setHidden(true);
    document.dispatchEvent(new Event('visibilitychange'));
    setHidden(false);
    document.dispatchEvent(new Event('visibilitychange'));
    document.dispatchEvent(new Event('keydown'));
    await vi.advanceTimersByTimeAsync(14_999);
    expect(poll).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(poll).toHaveBeenCalledTimes(2);
    // Back on the ordinary interval afterwards, and asked polls go at once again.
    poller.pollNow();
    expect(poll).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(poll).toHaveBeenCalledTimes(4);
  });

  it('holds a poll asked for during a request that is then refused for its rate', async () => {
    let finish: (served: { retryAfterMs: number }) => void = () => undefined;
    const poll = vi.fn().mockResolvedValue(true);
    const poller = startActivityPoller({ poll, onPause: vi.fn() });
    ({ stop } = poller);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(poll).toHaveBeenCalledTimes(2);
    poll.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    await vi.advanceTimersByTimeAsync(10_000);
    expect(poll).toHaveBeenCalledTimes(3);
    poller.pollNow();
    finish({ retryAfterMs: 5_000 });
    await vi.advanceTimersByTimeAsync(4_999);
    expect(poll).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(1);
    expect(poll).toHaveBeenCalledTimes(4);
  });

  it('polls again as soon as a short wait has passed', async () => {
    const poll = vi.fn().mockResolvedValueOnce({ retryAfterMs: 2_000 }).mockResolvedValue(true);
    ({ stop } = startActivityPoller({ poll, onPause: vi.fn() }));
    await vi.advanceTimersByTimeAsync(1_999);
    expect(poll).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(poll).toHaveBeenCalledTimes(2);
  });

  it('backs off when refusals follow one another', async () => {
    const poll = vi
      .fn()
      .mockResolvedValueOnce({ retryAfterMs: 1_000 })
      .mockResolvedValueOnce({ retryAfterMs: 1_000 })
      .mockResolvedValue(true);
    ({ stop } = startActivityPoller({ poll, onPause: vi.fn() }));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(poll).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(19_999);
    expect(poll).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(poll).toHaveBeenCalledTimes(3);
  });

  it('starts a refusal streak afresh after a pause', async () => {
    const poll = vi
      .fn()
      .mockResolvedValueOnce({ retryAfterMs: 1_000 })
      .mockResolvedValueOnce({ retryAfterMs: 1_000 })
      .mockResolvedValueOnce({ retryAfterMs: 2_000 })
      .mockResolvedValue(true);
    ({ stop } = startActivityPoller({ poll, onPause: vi.fn() }));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(poll).toHaveBeenCalledTimes(2);
    setHidden(true);
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(1_000);
    setHidden(false);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(poll).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(1_999);
    expect(poll).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(1);
    expect(poll).toHaveBeenCalledTimes(4);
  });

  it('keeps its ordinary cadence for a skipped poll after refusals', async () => {
    const poll = vi
      .fn()
      .mockResolvedValueOnce({ retryAfterMs: 1_000 })
      .mockResolvedValueOnce({ retryAfterMs: 1_000 })
      .mockResolvedValueOnce(undefined)
      .mockResolvedValue(true);
    ({ stop } = startActivityPoller({ poll, onPause: vi.fn() }));
    await vi.advanceTimersByTimeAsync(21_000);
    expect(poll).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(9_999);
    expect(poll).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(1);
    expect(poll).toHaveBeenCalledTimes(4);
  });

  it('says when a poll waits out a refusal without asking', async () => {
    const onHeld = vi.fn();
    const poll = vi.fn().mockResolvedValueOnce({ retryAfterMs: 5_000 }).mockResolvedValue(true);
    const poller = startActivityPoller({ poll, onPause: vi.fn(), onHeld });
    ({ stop } = poller);
    await vi.advanceTimersByTimeAsync(0);
    expect(onHeld).not.toHaveBeenCalled();
    poller.pollNow();
    expect(onHeld).toHaveBeenCalledOnce();
    expect(poll).toHaveBeenCalledTimes(1);
  });

  it('does not wait out a clock set back during a wait', async () => {
    vi.setSystemTime(2 * 60 * 60_000);
    const poll = vi.fn().mockResolvedValueOnce({ retryAfterMs: 10_000 }).mockResolvedValue(true);
    const poller = startActivityPoller({ poll, onPause: vi.fn() });
    ({ stop } = poller);
    await vi.advanceTimersByTimeAsync(0);
    vi.setSystemTime(60 * 60_000);
    poller.pollNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(poll).toHaveBeenCalledTimes(2);
  });

  it('removes listeners and timers on dispose and reports it once', async () => {
    const poll = vi.fn().mockResolvedValue(true);
    const onPause = vi.fn<(reason: PauseReason) => void>();
    const { stop: dispose } = startActivityPoller({ poll, onPause });
    dispose();
    dispose();
    expect(onPause).toHaveBeenCalledTimes(1);
    expect(onPause).toHaveBeenCalledWith('disposed');
    document.dispatchEvent(new Event('keydown'));
    await vi.advanceTimersByTimeAsync(120_000);
    expect(poll).toHaveBeenCalledTimes(1);
  });
});
