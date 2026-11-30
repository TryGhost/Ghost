import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useBrowseConfig } from '@tryghost/admin-x-framework/api/config';
import { useBrowseMembers } from '@tryghost/admin-x-framework/api/members';
import { useMultipleActiveSubscriptionsCount } from './use-multiple-active-subscriptions-count';

vi.mock('@tryghost/admin-x-framework/api/config', () => ({ useBrowseConfig: vi.fn() }));
vi.mock('@tryghost/admin-x-framework/api/members', () => ({ useBrowseMembers: vi.fn() }));

describe('useMultipleActiveSubscriptionsCount', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(useBrowseMembers).mockReturnValue({ data: undefined } as ReturnType<
      typeof useBrowseMembers
    >);
  });

  it.each([undefined, { config: {} }, { config: { memberActiveSubscriptionFilter: false } }])(
    'does not request the unsupported filter on an older or unresolved backend (%j)',
    (data) => {
      vi.mocked(useBrowseConfig).mockReturnValue({ data } as ReturnType<typeof useBrowseConfig>);
      const { result } = renderHook(() => useMultipleActiveSubscriptionsCount({ enabled: true }));
      expect(useBrowseMembers).toHaveBeenCalledWith(expect.objectContaining({ enabled: false }));
      expect(result.current).toEqual({ count: 0, hasResolvedCount: false });
    },
  );

  it('counts subscriptions when Core advertises support', () => {
    vi.mocked(useBrowseConfig).mockReturnValue({
      data: { config: { memberActiveSubscriptionFilter: true } },
    } as ReturnType<typeof useBrowseConfig>);
    vi.mocked(useBrowseMembers).mockReturnValue({
      data: { meta: { pagination: { total: 2 } } },
    } as ReturnType<typeof useBrowseMembers>);
    const { result, rerender } = renderHook(
      ({ enabled }) => useMultipleActiveSubscriptionsCount({ enabled }),
      { initialProps: { enabled: true } },
    );
    const options = vi.mocked(useBrowseMembers).mock.lastCall?.[0];
    expect(options?.enabled).toBe(true);
    expect(options?.searchParams?.filter).toBe('count.active_stripe_subscriptions:>1');
    expect(result.current).toEqual({ count: 2, hasResolvedCount: true });
    rerender({ enabled: false });
    expect(useBrowseMembers).toHaveBeenLastCalledWith(expect.objectContaining({ enabled: false }));
  });
});
