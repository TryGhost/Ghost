import { useMemo } from 'react';
import { useActiveVisitors } from '@tryghost/admin-x-framework';
import { useBrowseConfig } from '@tryghost/admin-x-framework/api/config';
import { useCurrentUser } from '@tryghost/admin-x-framework/api/current-user';
import {
  usePaidMembersEnabled,
  useWebAnalyticsEnabled,
} from '@tryghost/admin-x-framework/api/settings';
import {
  type MemberCountHistoryResponseType,
  type MemberStatusItem,
  type MrrHistoryResponseType,
  useMemberCountHistory,
  useMrrHistory,
} from '@tryghost/admin-x-framework/api/stats';
import { hasAdminAccess } from '@tryghost/admin-x-framework/api/users';

/** One of the top bar's numbers: `undefined` while it loads, `null` when it isn't shown. */
export type FrameStat<T> = T | null | undefined;

export interface FrameMrr {
  /** In the currency's minor unit (e.g. cents) */
  amount: number;
  currency: string;
}

export interface FrameStats {
  /** Visitors on the site in the last few minutes */
  online: FrameStat<number>;
  members: FrameStat<number>;
  memberTrend: number[];
  /** Monthly recurring revenue */
  mrr: FrameStat<FrameMrr>;
  mrrTrend: number[];
}

/** Both history endpoints use UTC calendar days, including today. */
export function trendDates(today: Date) {
  const days = 30;
  return Array.from({ length: days }, (_, index) => {
    const date = new Date(today);
    date.setUTCDate(today.getUTCDate() - (days - 1) + index);
    return date.toISOString().slice(0, 10);
  });
}

function totalMembers(totals: Pick<MemberStatusItem, 'free' | 'paid' | 'comped' | 'gift'>) {
  return totals.free + totals.paid + totals.comped + (totals.gift ?? 0);
}

export function memberStats(response: MemberCountHistoryResponseType | undefined) {
  if (!response?.meta?.totals) {
    return { members: undefined, memberTrend: [] };
  }
  // With date_from, Core returns a closing balance for every day in order.
  return {
    members: totalMembers(response.meta.totals),
    memberTrend: response.stats?.map(totalMembers) ?? [],
  };
}

/** Use the highest current MRR currency for the whole line, as Growth does. */
export function mrrStats(response: MrrHistoryResponseType | undefined, dates: string[]) {
  if (!response?.meta?.totals) {
    return { mrr: undefined, mrrTrend: [] };
  }
  const { totals } = response.meta;
  if (!totals.length) {
    return { mrr: { amount: 0, currency: 'usd' }, mrrTrend: [] };
  }
  const top = totals.reduce((max, total) => (total.mrr > max.mrr ? total : max));
  const mrr = { amount: top.mrr, currency: top.currency };
  const history = response.stats?.filter((row) => row.currency === top.currency);
  if (!history?.length) {
    return { mrr, mrrTrend: [] };
  }

  // Core dates the opening balance just before the first change, then only
  // returns days when MRR changes. Carry each balance through the gaps.
  const balances = new Map(history.map((row) => [row.date, row.mrr]));
  let balance = history[0].mrr;
  const mrrTrend = dates.map((date) => {
    balance = balances.get(date) ?? balance;
    return balance;
  });
  return { mrr, mrrTrend };
}

/**
 * The site's at-a-glance numbers for the frame's top bar. Only staff with
 * admin access see them (the stats endpoints are theirs, as Analytics is);
 * MRR only with paid members on, and visitors only with web analytics on. A
 * number that fails to load is left out rather than reported: the top bar is
 * on every screen.
 */
export function useFrameStats(): FrameStats {
  const { data: currentUser } = useCurrentUser();
  const canSeeStats = Boolean(currentUser && hasAdminAccess(currentUser));
  const paidMembersEnabled = usePaidMembersEnabled();
  const webAnalyticsEnabled = useWebAnalyticsEnabled();
  const statsConfig = useBrowseConfig().data?.config.stats;

  const today = new Date().toISOString().slice(0, 10);
  const dates = useMemo(() => trendDates(new Date(today)), [today]);
  const memberCount = useMemberCountHistory({
    searchParams: { date_from: dates[0] },
    enabled: canSeeStats,
    defaultErrorHandler: false,
  });
  const mrrHistory = useMrrHistory({
    searchParams: { date_from: dates[0] },
    enabled: canSeeStats && paidMembersEnabled === true,
    defaultErrorHandler: false,
  });
  const showOnline = canSeeStats && webAnalyticsEnabled && Boolean(statsConfig);
  const activeVisitors = useActiveVisitors({ statsConfig, enabled: showOnline });

  if (!currentUser) {
    return { online: undefined, members: undefined, memberTrend: [], mrr: undefined, mrrTrend: [] };
  }
  if (!canSeeStats) {
    return { online: null, members: null, memberTrend: [], mrr: null, mrrTrend: [] };
  }

  let online: FrameStat<number>;
  if (!showOnline || activeVisitors.error) {
    online = null;
  } else if (!activeVisitors.isLoading) {
    online = activeVisitors.activeVisitors;
  }

  return {
    online,
    ...(memberCount.isError ? { members: null, memberTrend: [] } : memberStats(memberCount.data)),
    ...(paidMembersEnabled === false || mrrHistory.isError
      ? { mrr: null, mrrTrend: [] }
      : mrrStats(mrrHistory.data, dates)),
  };
}
