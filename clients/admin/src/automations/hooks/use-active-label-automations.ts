import { useFeatureFlag, useFetchApi } from '@tryghost/admin-x-framework/hooks';
import { useQuery } from '@tanstack/react-query';
import { fetchActiveAutomationTriggers } from './fetch-active-automation-triggers';

export interface ActiveLabelAutomation {
  id: string;
  name: string;
  labelIds: string[];
}

/** Loads trigger references for label workflows, without retaining email graphs. */
export function useActiveLabelAutomations({ enabled }: { enabled: boolean }) {
  const automationsEnabled = useFeatureFlag('automations');
  const leadMagnetsEnabled = useFeatureFlag('automationsLeadMagnets');
  const fetchApi = useFetchApi();

  const shouldCheck = enabled && automationsEnabled && leadMagnetsEnabled;
  const query = useQuery({
    // Shares invalidation with automation edits, without mixing browse/detail cache shapes.
    queryKey: ['AutomationsResponseType', 'label-triggers'],
    enabled: shouldCheck,
    staleTime: 0,
    retry: false,
    queryFn: async ({ signal }) => {
      const automations = await fetchActiveAutomationTriggers({ fetchApi, signal });
      return automations.map(({ id, name, trigger_rules: triggerRules }) => ({
        id,
        name,
        labelIds: triggerRules.flatMap((rule) =>
          rule.trigger_type === 'label_added' && rule.label_id ? [rule.label_id] : [],
        ),
      }));
    },
  });

  async function checkActiveLabelAutomations() {
    if (!automationsEnabled || !leadMagnetsEnabled) {
      return [];
    }
    const result = await query.refetch({ throwOnError: true, cancelRefetch: false });
    return result.data ?? [];
  }

  return {
    data: shouldCheck ? (query.data ?? []) : [],
    isLoading: shouldCheck && (query.isPending || query.isFetching),
    isError: shouldCheck && query.isError,
    check: checkActiveLabelAutomations,
  };
}
