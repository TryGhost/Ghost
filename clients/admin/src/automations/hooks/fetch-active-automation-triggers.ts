import {
  AutomationReferencesResponseSchema,
  AutomationTriggerReferencesResponseSchema,
} from '@tryghost/admin-x-framework/api/automations';
import { APIError } from '@tryghost/admin-x-framework/errors';
import { apiUrl } from '@tryghost/admin-x-framework/helpers';
import type { useFetchApi } from '@tryghost/admin-x-framework/hooks';

/** Reads the trigger rules of every active automation, without retaining email graphs. */
export async function fetchActiveAutomationTriggers({
  fetchApi,
  signal,
}: {
  fetchApi: ReturnType<typeof useFetchApi>;
  signal: AbortSignal;
}) {
  async function readAutomationTriggers(id: string) {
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

  const data = await fetchApi<unknown>(apiUrl('/automations/'), { signal, retry: false });
  const response = AutomationReferencesResponseSchema.parse(data);
  // Browse returns summaries; trigger rules are only available on the read endpoint.
  const details = await Promise.all(
    response.automations
      .filter(({ status }) => status === 'active')
      .map(({ id }) => readAutomationTriggers(id)),
  );
  return details
    .flatMap(({ automations }) => automations)
    .filter((automation) => automation.status === 'active');
}
