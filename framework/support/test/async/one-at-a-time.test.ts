import assert from 'node:assert/strict';
import { describe, it, vi } from 'vitest';
import { oneAtATime } from '../../src/async/index.ts';

/**
 * A helper function to give the event loop a little time.
 */
const eventLoop = () => Promise.resolve();

/**
 * Promise.withResolvers, which the package's ES2023 library types do not declare.
 */
function withResolvers<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('oneAtATime', function () {
  it('calls function immediately when idle', async function () {
    const fn = vi.fn().mockResolvedValue(undefined);
    const run = oneAtATime(fn);
    assert.equal(fn.mock.calls.length, 0);

    // idle -> running
    run();
    assert.equal(fn.mock.calls.length, 1);

    // running -> idle
    await eventLoop();

    // idle -> running
    run();
    assert.equal(fn.mock.calls.length, 2);
  });

  it('enqueues a second call while the first is still running', async function () {
    const first = withResolvers<void>();
    const fn = vi.fn().mockResolvedValue(undefined).mockReturnValueOnce(first.promise);
    const run = oneAtATime(fn);
    assert.equal(fn.mock.calls.length, 0);

    // idle -> running
    run();
    assert.equal(fn.mock.calls.length, 1);

    // running -> running+queued
    run();
    assert.equal(fn.mock.calls.length, 1);

    // running+queued -> running
    first.resolve();
    await eventLoop();
    assert.equal(fn.mock.calls.length, 2);
  });

  it('only enqueues, at most, one additional call', async function () {
    const first = withResolvers<void>();
    const second = withResolvers<void>();
    const fn = vi
      .fn()
      .mockResolvedValue(undefined)
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const run = oneAtATime(fn);
    assert.equal(fn.mock.calls.length, 0);

    // idle -> running
    run();
    assert.equal(fn.mock.calls.length, 1);

    // running -> running+queued
    run();
    run();
    run();
    run();
    assert.equal(fn.mock.calls.length, 1);

    // running+queued -> running
    first.resolve();
    await eventLoop();
    assert.equal(fn.mock.calls.length, 2);

    // running -> running+queued
    run();
    assert.equal(fn.mock.calls.length, 2);

    // running+queued -> running
    second.resolve();
    await eventLoop();
    assert.equal(fn.mock.calls.length, 3);
  });

  it('ignores all errors', async function () {
    const first = withResolvers<never>();
    const second = withResolvers<never>();
    const fn = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const run = oneAtATime(fn);

    // idle -> running
    run();
    assert.equal(fn.mock.calls.length, 1);

    // running -> running+queued
    run();

    // running+queued -> running
    first.reject(new Error('failure'));
    await eventLoop();
    assert.equal(fn.mock.calls.length, 2);

    // running -> idle
    second.reject(new Error('failure'));
    await eventLoop();
  });

  it('gives callers during a run one promise, which resolves when that run ends', async function () {
    const first = withResolvers<void>();
    const fn = vi.fn().mockResolvedValue(undefined).mockReturnValueOnce(first.promise);
    const run = oneAtATime(fn);

    // idle -> running
    const p1 = run();
    let isP1Resolved = false;
    p1.then(() => {
      isP1Resolved = true;
    });
    await eventLoop();
    assert.equal(isP1Resolved, false);

    // running -> running+queued
    const p2 = run();
    assert.equal(p1, p2, 'concurrent callers receive same promise');
    await eventLoop();
    assert.equal(isP1Resolved, false);

    // running+queued -> running
    first.resolve();
    await Promise.all([p1, p2]);
    assert.equal(isP1Resolved, true);
  });

  it('returns a new promise for each fresh invocation after going idle', async function () {
    const fn = vi.fn().mockResolvedValue(undefined);
    const run = oneAtATime(fn);

    const p1 = run();
    await p1;
    const p2 = run();

    assert.notEqual(p1, p2);
  });
});
