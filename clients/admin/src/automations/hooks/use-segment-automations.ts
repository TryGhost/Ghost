import {
  AutomationReferencesResponseSchema,
  AutomationTriggerReferencesResponseSchema,
} from '@tryghost/admin-x-framework/api/automations';
import { APIError } from '@tryghost/admin-x-framework/errors';
import { apiUrl } from '@tryghost/admin-x-framework/helpers';
import { useFeatureFlag, useFetchApi } from '@tryghost/admin-x-framework/hooks';
import { useQuery } from '@tanstack/react-query';

/** The active automations a segment triggers, which stop it being deleted. */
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
  async function readAutomationTriggers({ id, signal }: { id: string; signal: AbortSignal }) {
    try {
      const detail = await fetchApi<unknown>(apiUrl(`/automations/${id}/`), {
        signal,
        retry: false,
      });
      return AutomationTriggerReferencesResponseSchema.parse(detail);
    } catch (error) {
      // The automation may have been deleted after browsing.
      if (error instanceof APIError && error.response?.status === 404) {
        return { automations: [] };
      }
      throw error;
    }
  }

  const shouldCheck = enabled && automationsEnabled && segmentsEnabled;
  const query = useQuery({
    // Shares invalidation with automation edits, without mixing browse/detail cache shapes.
    queryKey: ['AutomationsResponseType', 'segment-triggers'],
    enabled: shouldCheck,
    staleTime: 0,
    retry: false,
    queryFn: async ({ signal }) => {
      const data = await fetchApi<unknown>(apiUrl('/automations/'), { signal, retry: false });
      const response = AutomationReferencesResponseSchema.parse(data);
      // Browse returns summaries; trigger rules are only available on the read endpoint.
      const details = await Promise.all(
        response.automations
          .filter(({ status }) => status === 'active')
          .map(({ id }) => readAutomationTriggers({ id, signal })),
      );
      return details
        .flatMap(({ automations }) => automations)
        .filter((automation) => automation.status === 'active')
        .map(({ id, name, trigger_rules: triggerRules }) => ({
          id,
          name,
          segmentIds: triggerRules.flatMap((rule) =>
            rule.trigger_type === 'segment_entered' && rule.segment_id ? [rule.segment_id] : [],
          ),
        }));
    },
  });

  const automations = (shouldCheck ? (query.data ?? []) : [])
    .filter(({ segmentIds }) => segmentIds.includes(segmentId))
    .map(({ id, name }) => ({ id, name }));

  return {
    automations,
    isLoading: shouldCheck && (query.isPending || query.isFetching),
    isError: shouldCheck && query.isError,
    refetch: query.refetch,
  };
}
