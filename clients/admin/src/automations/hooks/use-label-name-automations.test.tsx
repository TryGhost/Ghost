import type { ReactNode } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useLabelNameAutomations } from './use-label-name-automations';

const { fetchApi } = vi.hoisted(() => ({ fetchApi: vi.fn() }));
vi.mock('@tryghost/admin-x-framework/hooks', () => ({
  useFeatureFlag: () => true,
  useFetchApi: () => fetchApi,
}));

const triggerLabel = {
  id: 'label-1',
  name: 'Alpha',
  slug: 'alpha',
  created_at: '',
  updated_at: '',
};
const automation = { id: 'automation-1', name: 'Welcome', status: 'active' };
let labelResponse: unknown;

function renderLookup() {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: 0 } } });
  return renderHook(
    () => useLabelNameAutomations({ labels: [], labelNames: ['Bravo'], enabled: true }),
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  );
}

beforeEach(() => {
  fetchApi.mockReset();
  labelResponse = { labels: [triggerLabel] };
  fetchApi.mockImplementation((url: string) => {
    if (url.endsWith('/automations/')) {
      return Promise.resolve({ automations: [automation] });
    }
    if (url.endsWith('/automations/automation-1/')) {
      return Promise.resolve({
        automations: [
          {
            ...automation,
            trigger_rules: [{ trigger_type: 'label_added', label_id: triggerLabel.id }],
          },
        ],
      });
    }
    if (url.endsWith('/labels/label-1/')) {
      return Promise.resolve(labelResponse);
    }
    throw new Error(`Unexpected URL: ${url}`);
  });
});

describe('CSV label automation lookup', () => {
  it('refreshes trigger label names before checking CSV matches', async () => {
    const { result } = renderLookup();
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.matches).toEqual([]);

    const renamed = { ...triggerLabel, name: 'Bravo' };
    labelResponse = { labels: [renamed] };
    await act(async () => {
      expect(await result.current.check()).toEqual([
        { label: renamed, automations: [{ id: automation.id, name: automation.name }] },
      ]);
    });
  });

  it('rejects a label read without the expected record instead of reporting no matches', async () => {
    labelResponse = { labels: [] };
    const { result } = renderLookup();
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    await act(async () => {
      await expect(result.current.check()).rejects.toThrow();
    });
    await waitFor(() => expect(result.current.isError).toBe(true));
  });
});
