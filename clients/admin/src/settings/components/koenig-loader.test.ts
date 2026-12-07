import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { EditorResource } from './koenig-loader';

const fetchKoenigLexical = vi.hoisted(() => vi.fn<(release: string) => Promise<unknown>>());
const config = vi.hoisted(() => ({ loaded: true, failed: false, upgraded: false }));

vi.mock('@/utils/fetch-koenig-lexical', () => ({ fetchKoenigLexical }));
vi.mock('@tryghost/admin-x-framework/api/config', () => ({
  useBrowseConfig: () => ({
    data: config.loaded ? { config: {} } : undefined,
    isError: config.failed,
  }),
}));
vi.mock('@tryghost/admin-x-framework/hooks', () => ({
  useFeatureFlag: () => config.upgraded,
}));

const importLoader = () => import('./koenig-loader');

/** Drives the resource past its pending state by awaiting the promise Suspense would throw. */
const settle = async (resource: EditorResource) => {
  try {
    resource.read();
  } catch (thrown) {
    if (!(thrown instanceof Promise)) {
      throw thrown;
    }
    await thrown;
  }
};

describe('loadKoenig', () => {
  beforeEach(() => {
    vi.resetModules();
    fetchKoenigLexical.mockReset();
  });

  it('hands every caller the same resource and fetches once', async () => {
    const koenig = { KoenigComposer: () => null };
    fetchKoenigLexical.mockResolvedValue(koenig);

    const { loadKoenig } = await importLoader();
    const first = loadKoenig('current');
    const second = loadKoenig('current');

    expect(second).toBe(first);
    expect(fetchKoenigLexical).toHaveBeenCalledTimes(1);

    await settle(first);
    expect(second.read()).toBe(koenig);
  });

  it('retries after a failed load instead of replaying the error', async () => {
    const koenig = { KoenigComposer: () => null };
    fetchKoenigLexical.mockRejectedValueOnce(new Error('offline'));
    fetchKoenigLexical.mockResolvedValueOnce(koenig);

    const { loadKoenig } = await importLoader();
    const failed = loadKoenig('current');
    await settle(failed);

    expect(() => failed.read()).toThrow('offline');

    const retried = loadKoenig('current');
    expect(retried).not.toBe(failed);

    await settle(retried);
    expect(retried.read()).toBe(koenig);
    expect(fetchKoenigLexical).toHaveBeenCalledTimes(2);
  });

  it('reads the version of the Koenig an editor loaded, and none before', async () => {
    fetchKoenigLexical.mockResolvedValue({ KoenigComposer: () => null, version: '1.2.3' });

    const { loadKoenig, loadedKoenigVersion } = await importLoader();
    const resource = loadKoenig('current');

    expect(loadedKoenigVersion()).toBeUndefined();
    await settle(resource);
    expect(loadedKoenigVersion()).toBe('1.2.3');
  });
});

describe('loadKoenig releases', () => {
  beforeEach(() => {
    vi.resetModules();
    fetchKoenigLexical.mockReset();
  });

  it('loads and caches each release separately', async () => {
    const current = { KoenigComposer: () => null, version: 'current' };
    const legacy = { KoenigComposer: () => null, version: 'legacy' };
    fetchKoenigLexical.mockImplementation((release) =>
      Promise.resolve(release === 'legacy' ? legacy : current),
    );

    const { loadKoenig } = await importLoader();
    const legacyResource = loadKoenig('legacy');
    const currentResource = loadKoenig('current');
    await settle(legacyResource);
    await settle(currentResource);

    expect(legacyResource.read()).toBe(legacy);
    expect(currentResource.read()).toBe(current);
    expect(loadKoenig('legacy')).toBe(legacyResource);
    expect(fetchKoenigLexical.mock.calls).toEqual([['legacy'], ['current']]);
  });

  it('marks the legacy release in the version error reports carry', async () => {
    fetchKoenigLexical.mockResolvedValue({ KoenigComposer: () => null, version: '2.5.0' });

    const { loadedKoenigVersion, preloadKoenig } = await importLoader();
    await preloadKoenig('legacy');

    expect(loadedKoenigVersion()).toBe('2.5.0+legacy');
  });
});

describe('useLoadedKoenigRelease', () => {
  beforeEach(() => {
    vi.resetModules();
    config.loaded = true;
    config.failed = false;
    config.upgraded = false;
  });

  it('picks the release once the config has loaded', async () => {
    config.loaded = false;
    const { useLoadedKoenigRelease } = await importLoader();
    const { result, rerender } = renderHook(() => useLoadedKoenigRelease());
    expect(result.current).toBeUndefined();

    config.loaded = true;
    config.upgraded = true;
    rerender();
    expect(result.current).toBe('current');
  });

  it('falls back to Lexical 0.13 when the config fails to load', async () => {
    config.loaded = false;
    config.failed = true;
    const { useLoadedKoenigRelease } = await importLoader();
    expect(renderHook(() => useLoadedKoenigRelease()).result.current).toBe('legacy');
  });

  it('keeps the release a page picked when the flag changes', async () => {
    const { useLoadedKoenigRelease } = await importLoader();
    const { result, rerender } = renderHook(() => useLoadedKoenigRelease());
    expect(result.current).toBe('legacy');

    config.upgraded = true;
    rerender();
    expect(result.current).toBe('legacy');
    expect(renderHook(() => useLoadedKoenigRelease()).result.current).toBe('legacy');
  });
});

describe('preloadKoenig', () => {
  beforeEach(() => {
    vi.resetModules();
    fetchKoenigLexical.mockReset();
  });

  it('hands the preloaded Koenig to the next editor without suspending or fetching again', async () => {
    const koenig = { KoenigComposer: () => null };
    fetchKoenigLexical.mockResolvedValue(koenig);

    const { loadKoenig, preloadKoenig } = await importLoader();
    await preloadKoenig('current');

    expect(loadKoenig('current').read()).toBe(koenig);
    expect(fetchKoenigLexical).toHaveBeenCalledTimes(1);
  });

  it('reads the version of the Koenig it preloaded', async () => {
    fetchKoenigLexical.mockResolvedValue({ KoenigComposer: () => null, version: '1.2.3' });

    const { loadedKoenigVersion, preloadKoenig } = await importLoader();
    await preloadKoenig('current');

    expect(loadedKoenigVersion()).toBe('1.2.3');
  });

  it('leaves a failed preload for the editor to load again', async () => {
    const koenig = { KoenigComposer: () => null };
    fetchKoenigLexical.mockRejectedValueOnce(new Error('offline'));
    fetchKoenigLexical.mockResolvedValueOnce(koenig);

    const { loadKoenig, preloadKoenig } = await importLoader();
    await preloadKoenig('current').catch(() => undefined);

    const resource = loadKoenig('current');
    await settle(resource);
    expect(resource.read()).toBe(koenig);
    expect(fetchKoenigLexical).toHaveBeenCalledTimes(2);
  });
});
