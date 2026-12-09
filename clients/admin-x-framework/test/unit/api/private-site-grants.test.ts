import { QueryClient } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderHookWithProviders } from '../../../src/test/test-utils';
import { useGetPrivateSiteGrant } from '../../../src/api/private-site-grants';
import { useEditSettings, useRegenerateAccessCode } from '../../../src/api/settings';
import { APIError } from '../../../src/utils/errors';
import { withMockFetch } from '../../utils/mock-fetch';

const NOW = Date.parse('2026-12-01T12:00:00.000Z');

function grantResponse(grant: string, expiresAt: number) {
  return {
    json: {
      private_site_grants: [{ grant, expires_at: new Date(expiresAt).toISOString() }],
    },
    headers: { 'content-type': 'application/json' },
  };
}

function renderGetGrant() {
  // The app's own client keeps a query after its last fetch, which reuse needs
  const queryClient = new QueryClient();
  return renderHookWithProviders(() => useGetPrivateSiteGrant(), { queryClient }).result;
}

describe('useGetPrivateSiteGrant', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('requests a grant from the private site grants endpoint', async () => {
    await withMockFetch(grantResponse('grant-1', NOW + 60_000), async (mock) => {
      const result = renderGetGrant();

      await expect(result.current()).resolves.toBe('grant-1');
      expect(mock.calls[0][0]).toBe(
        'http://localhost:3000/ghost/api/admin/settings/private_site_grants/',
      );
      expect(mock.calls[0][1].method).toBe('GET');
    });
  });

  it('reuses a grant until it is close to expiring', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });

    await withMockFetch(grantResponse('grant-1', NOW + 45_000), async (mock) => {
      const result = renderGetGrant();

      await expect(result.current()).resolves.toBe('grant-1');
      vi.setSystemTime(NOW + 24_000);
      await expect(result.current()).resolves.toBe('grant-1');
      expect(mock.calls).toHaveLength(1);

      // 20 seconds before it expires
      vi.setSystemTime(NOW + 26_000);
      await result.current();
      expect(mock.calls).toHaveLength(2);
    });
  });

  it('reuses a grant for no more than 30 seconds, whatever its expiry', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });

    await withMockFetch(grantResponse('grant-1', NOW + 10 * 60_000), async (mock) => {
      const result = renderGetGrant();

      await result.current();
      vi.setSystemTime(NOW + 29_000);
      await result.current();
      expect(mock.calls).toHaveLength(1);

      vi.setSystemTime(NOW + 31_000);
      await result.current();
      expect(mock.calls).toHaveLength(2);
    });
  });

  it.each([
    [
      'settings are saved',
      () => {
        const { mutateAsync } = useEditSettings();
        return () => mutateAsync([{ key: 'password', value: 'new-code' }]);
      },
    ],
    [
      'the access code is regenerated',
      () => {
        const { mutateAsync } = useRegenerateAccessCode();
        return () => mutateAsync(null);
      },
    ],
  ])('requests a new grant once %s', async (_name, useSave) => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });

    await withMockFetch(grantResponse('grant-1', NOW + 10 * 60_000), async (mock) => {
      const { result } = renderHookWithProviders(
        () => ({ getGrant: useGetPrivateSiteGrant(), save: useSave() }),
        { queryClient: new QueryClient() },
      );

      await result.current.getGrant();
      await result.current.getGrant();
      expect(mock.calls).toHaveLength(1);

      await result.current.save();
      await result.current.getGrant();
      expect(mock.calls.map((call: [string]) => call[0].replace(/\?.*$/, ''))).toEqual([
        'http://localhost:3000/ghost/api/admin/settings/private_site_grants/',
        expect.stringMatching(/\/settings\/(?:access_code\/regenerate\/)?$/),
        'http://localhost:3000/ghost/api/admin/settings/private_site_grants/',
      ]);
    });
  });

  it('requests a new grant each time when the last one is already close to expiring', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });

    await withMockFetch(grantResponse('grant-1', NOW + 15_000), async (mock) => {
      const result = renderGetGrant();

      await result.current();
      await result.current();
      expect(mock.calls).toHaveLength(2);
    });
  });

  it('resolves null when the site gives no grant', async () => {
    await withMockFetch({ json: { private_site_grants: [] } }, async () => {
      const result = renderGetGrant();

      await expect(result.current()).resolves.toBeNull();
    });
  });

  it('rejects when Ghost has no grants endpoint, and asks only once', async () => {
    await withMockFetch(
      { status: 404, ok: false, json: { errors: [{ message: 'Resource not found' }] } },
      async (mock) => {
        const result = renderGetGrant();

        await expect(result.current()).rejects.toBeInstanceOf(APIError);
        await expect(result.current()).rejects.toBeInstanceOf(APIError);
        expect(mock.calls).toHaveLength(1);
      },
    );
  });

  it('rejects a response that is not a list of grants, and asks again next time', async () => {
    await withMockFetch(
      {
        json: { private_site_grants: [{ grant: 42 }] },
        headers: { 'content-type': 'application/json' },
      },
      async (mock) => {
        const result = renderGetGrant();

        await expect(result.current()).rejects.toThrow();
        await expect(result.current()).rejects.toThrow();
        expect(mock.calls).toHaveLength(2);
      },
    );
  });

  it('asks again after a request fails another way', async () => {
    await withMockFetch(
      { status: 500, ok: false, json: { errors: [{ message: 'Internal server error' }] } },
      async (mock) => {
        const result = renderGetGrant();

        await expect(result.current()).rejects.toBeInstanceOf(APIError);
        await expect(result.current()).rejects.toBeInstanceOf(APIError);
        expect(mock.calls).toHaveLength(2);
      },
    );
  });
});
