import { useBrowseConfig } from '@tryghost/admin-x-framework/api/config';

/**
 * Whether the site's config sets up a marketplace. Browse is the marketplace, so a site without
 * one has no Browse at all.
 */
export function useHasMarketplace(): boolean {
  const { data } = useBrowseConfig({ refetchOnMount: false });
  return data?.config.marketplaceIsConfigured === true;
}
