import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, type Mock, vi } from 'vitest';
import { SoonestTimer } from '../../src/async/index.ts';

describe('SoonestTimer', function () {
  let callback: Mock<() => void>;

  beforeEach(function () {
    vi.useFakeTimers({ now: new Date('2026-01-01T00:00:00.000Z') });
    callback = vi.fn();
  });

  afterEach(function () {
    vi.useRealTimers();
  });

  it('runs the callback when the scheduled date arrives', async function () {
    const timer = new SoonestTimer(callback);

    timer.scheduleAt(new Date(Date.now() + 1000));
    await vi.advanceTimersByTimeAsync(999);

    assert.equal(callback.mock.calls.length, 0);

    await vi.advanceTimersByTimeAsync(1);

    assert.deepEqual(callback.mock.calls, [[]]);
  });

  it('can run a callback scheduled far in the future', async function () {
    const timer = new SoonestTimer(callback);
    const thirtyDays = 30 * 24 * 60 * 60 * 1000;

    timer.scheduleAt(new Date(Date.now() + thirtyDays));
    await vi.advanceTimersByTimeAsync(thirtyDays - 1);

    assert.equal(callback.mock.calls.length, 0);

    await vi.advanceTimersByTimeAsync(1);

    assert.deepEqual(callback.mock.calls, [[]]);
  });

  it('replaces a scheduled callback when the new date is sooner', async function () {
    const timer = new SoonestTimer(callback);

    timer.scheduleAt(new Date(Date.now() + 10_000));
    timer.scheduleAt(new Date(Date.now() + 5000));
    await vi.advanceTimersByTimeAsync(4999);

    assert.equal(callback.mock.calls.length, 0);

    await vi.advanceTimersByTimeAsync(1);

    assert.deepEqual(callback.mock.calls, [[]]);

    await vi.advanceTimersByTimeAsync(5000);

    assert.equal(callback.mock.calls.length, 1);
  });

  it('keeps the scheduled callback when the new date is later', async function () {
    const timer = new SoonestTimer(callback);

    timer.scheduleAt(new Date(Date.now() + 5000));
    timer.scheduleAt(new Date(Date.now() + 10_000));
    await vi.advanceTimersByTimeAsync(4999);

    assert.equal(callback.mock.calls.length, 0);

    await vi.advanceTimersByTimeAsync(1);

    assert.deepEqual(callback.mock.calls, [[]]);

    await vi.advanceTimersByTimeAsync(5000);

    assert.equal(callback.mock.calls.length, 1);
  });
});
