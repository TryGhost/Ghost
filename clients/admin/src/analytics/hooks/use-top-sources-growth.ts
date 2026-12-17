import { keepPreviousData } from '@tanstack/react-query';
import { useFeatureFlag } from '@tryghost/admin-x-framework/hooks';
import { ALL_AUDIENCES } from '@/shared/analytics/constants';
import { formatQueryDate, getRangeDates } from '@/shared/analytics/chart-helpers';
import { getAudienceQueryParam } from '@/shared/analytics/audience';
import { useTopSourcesGrowth as useTopSourcesGrowthAPI } from '@tryghost/admin-x-framework/api/referrers';

export const useTopSourcesGrowth = (
  range: number,
  orderBy: string = 'signups desc',
  limit: number | 'all' = 50,
) => {
  const mobile = useFeatureFlag('admin7Mobile');
  const admin7Design = useFeatureFlag('admin7Design');
  const { startDate, endDate, timezone } = getRangeDates(range);

  const searchParams: Record<string, string> = {
    date_from: formatQueryDate(startDate),
    date_to: formatQueryDate(endDate),
    member_status: getAudienceQueryParam(ALL_AUDIENCES),
    order: orderBy,
    limit: limit.toString(),
  };

  if (timezone) {
    searchParams.timezone = timezone;
  }

  return useTopSourcesGrowthAPI({
    searchParams,
    // Keep the sheet mounted while fetching all sources or changing the sort order.
    placeholderData: mobile || admin7Design ? keepPreviousData : undefined,
  });
};
