import { useFeatureFlag, useFetchApi } from '@tryghost/admin-x-framework/hooks';
import { useQuery } from '@tanstack/react-query';
import { fetchActiveAutomationTriggers } from './fetch-active-automation-triggers';

/** The active automations triggered by entering the segment with `segmentId`. */
export function useSegmentAutomations({
  segmentId,
  enabled,
}: {
  segmentId: string;
  enabled: boolean;
}) {
  const automationsEnabled = useFeatureFlag('automations');
  const segmentsEnabled = useFeatureFlag('automationsSegments');
  const fetchApi = useFetchApi();

  const shouldCheck = enabled && automationsEnabled && segmentsEnabled;
  const query = useQuery({
    // Shares invalidation with automation edits, without mixing browse/detail cache shapes.
    queryKey: ['AutomationsResponseType', 'segment-triggers'],
    enabled: shouldCheck,
    staleTime: 0,
    retry: false,
    queryFn: async ({ signal }) => await fetchActiveAutomationTriggers({ fetchApi, signal }),
  });

  const automations = (shouldCheck ? (query.data ?? []) : [])
    .filter(({ trigger_rules: triggerRules }) =>
      triggerRules.some(
        (rule) => rule.trigger_type === 'segment_entered' && rule.segment_id === segmentId,
      ),
    )
    .map(({ id, name }) => ({ id, name }));

  return {
    automations,
    isFetching: shouldCheck && query.isFetching,
    refetch: () => query.refetch(),
  };
}
