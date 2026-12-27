import { HumanReadableError, chooseBestErrorMessage } from '../src/utils/errors';
import { vi } from 'vitest';

vi.mock('@tryghost/i18n/registry/portal', () => {
  const mockT = vi.fn((message, params) => {
    if (params?.number) {
      return `translated ${message.replace('{number}', params.number)}`;
    }
    return `translated ${message}`;
  });

  return {
    default: vi.fn(() => ({
      t: mockT,
    })),
  };
});

describe('error messages are set correctly', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test('keeps the default and generic fallbacks for thrown values without a message', () => {
    expect(chooseBestErrorMessage('network error', 'Try again')).toBe('Try again');
    expect(chooseBestErrorMessage('network error')).toBe(
      'translated An error occurred: network error',
    );
    expect(chooseBestErrorMessage(null)).toBe('translated An error occurred');
    expect(() => chooseBestErrorMessage(null, 'Try again')).toThrow(TypeError);
  });

  test('handles thrown callables with messages and rejects malformed message values', () => {
    const error = Object.assign(() => {}, { message: 'Invalid verification code' });
    expect(chooseBestErrorMessage(error)).toBe('translated Invalid verification code');
    expect(() => chooseBestErrorMessage({ message: 42 })).toThrow(TypeError);
  });

  test('reads messages from boxed strings and proxies like plain ones', () => {
    const boxed = { message: new String('Too many attempts try again in 5 minutes.') };
    expect(chooseBestErrorMessage(boxed, 'Try again')).toBe(
      'translated Too many attempts try again in 5 minutes.',
    );

    const proxied = new Proxy(
      {},
      { get: (_, key) => (key === 'message' ? 'Invalid verification code' : undefined) },
    );
    expect(chooseBestErrorMessage(proxied, 'Try again')).toBe(
      'translated Invalid verification code',
    );
  });

  test('keeps unchecked server codes and properties as sent', async () => {
    const response = new Response(
      '{"errors":[{"message":42,"code":7,"property":{"key":"custom"}}]}',
      { status: 422 },
    );
    const error = await HumanReadableError.fromApiResponse(response);
    expect(error?.message).toBe('42');
    expect(error?.code).toBe(7);
    expect(error?.property).toEqual({ key: 'custom' });
  });

  test('handles 400 error without defaultMessage', async () => {
    const error = new Response('{"errors":[{"message":"This is a 400 error"}]}', { status: 400 });
    const humanReadableError = await HumanReadableError.fromApiResponse(error);
    expect(chooseBestErrorMessage(humanReadableError, null)).toEqual(
      'translated This is a 400 error',
    );
  });

  test('handles an error with defaultMessage not a special message', async () => {
    const error = new Response('{"errors":[{"message":"This is a 400 error"}]}', { status: 400 });
    const humanReadableError = await HumanReadableError.fromApiResponse(error);
    // note that the default message is passed in already-translated.
    expect(chooseBestErrorMessage(humanReadableError, 'translated default message')).toEqual(
      'translated default message',
    );
  });

  test('handles an error with defaultMessage that is a special message', async () => {
    const error = new Response(
      '{"errors":[{"message":"Too many attempts try again in {number} minutes."}]}',
      { status: 400 },
    );
    const humanReadableError = await HumanReadableError.fromApiResponse(error);
    expect(chooseBestErrorMessage(humanReadableError, 'this is the default message')).toEqual(
      'translated Too many attempts try again in {number} minutes.',
    );
  });

  test('handles an error when the message has a number', async () => {
    const error = new Response(
      '{"errors":[{"message":"Too many attempts try again in 10 minutes."}]}',
      { status: 400 },
    );
    const humanReadableError = await HumanReadableError.fromApiResponse(error);
    expect(chooseBestErrorMessage(humanReadableError, 'this is the default message')).toEqual(
      'translated Too many attempts try again in 10 minutes.',
    );
  });

  test('translates recovery instructions only for the per-code attempt limit', () => {
    const fallback = 'Failed to verify code, please try again';
    const error = { code: 'OTC_CODE_ATTEMPTS_RATE_LIMITED', message: 'Rate limited' };
    expect(chooseBestErrorMessage(error, fallback)).toBe(
      'translated Too many attempts. Use the link in your email or request a new code.',
    );
    expect(
      chooseBestErrorMessage({ ...error, code: 'OTC_TOTAL_ATTEMPTS_RATE_LIMITED' }, fallback),
    ).toBe(fallback);
  });

  test('handles a 500 error', async () => {
    const error = new Response('{"errors":[{"message":"This is a 500 error"}]}', { status: 500 });
    const humanReadableError = await HumanReadableError.fromApiResponse(error);
    expect(chooseBestErrorMessage(humanReadableError, null)).toEqual(
      'translated A server error occurred',
    );
  });

  test('handles a 404 json api error', async () => {
    const error = new Response('{"errors":[{"message":"Gift not found."}]}', {
      status: 404,
      headers: {
        'Content-Type': 'application/json',
      },
    });
    const humanReadableError = await HumanReadableError.fromApiResponse(error);
    expect(chooseBestErrorMessage(humanReadableError, null)).toEqual('translated Gift not found.');
  });

  test('gets the magic link error message correctly', async () => {
    const error = new Response('{"errors":[{"message":"Failed to send magic link email"}]}', {
      status: 400,
    });
    const humanReadableError = await HumanReadableError.fromApiResponse(error);
    expect(chooseBestErrorMessage(humanReadableError, null)).toEqual(
      'translated Failed to send magic link email',
    );
  });
});
