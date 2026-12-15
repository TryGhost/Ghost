import { describe, expect, it } from 'vitest';
import { HostLimitError } from '@tryghost/admin-x-framework/errors';
import { LimitCheckError } from '@/editor/publish/publish-options';
import { memberCountReadError, rethrowLimitRejection } from '@/editor/publish/use-publish-limits';

describe('rethrowLimitRejection', () => {
  it('passes a reached limit through as the host’s message', () => {
    const reached = new HostLimitError({ message: 'Over your email limit, please upgrade.' });

    expect(() => rethrowLimitRejection('emails', reached)).toThrow(reached);
  });

  it('turns anything else into a check that could not run', () => {
    const offline = new Error('Network request failed');
    let thrown: unknown;

    try {
      rethrowLimitRejection('emails', offline);
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(LimitCheckError);
    expect(thrown).toMatchObject({ limit: 'emails', cause: offline });
  });
});

describe('memberCountReadError', () => {
  const failure = new Error('Authorization failed');

  it('finds a member count that failed during the check', () => {
    expect(memberCountReadError({ status: 'error', error: failure, errorUpdatedAt: 20 }, 10)).toBe(
      failure,
    );
  });

  it('ignores a count that succeeded, or failed before the check started', () => {
    expect(memberCountReadError({ status: 'success', error: null, errorUpdatedAt: 0 }, 10)).toBe(
      null,
    );
    expect(memberCountReadError({ status: 'error', error: failure, errorUpdatedAt: 5 }, 10)).toBe(
      null,
    );
    expect(memberCountReadError(undefined, 10)).toBe(null);
  });
});
