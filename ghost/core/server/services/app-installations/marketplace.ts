import type { AppManifest } from '@tryghost/app-contracts/manifest';
import { z } from 'zod';
import type { marketplace } from '../../../shared/config/schema/apps';

export type MarketplaceConfig = z.infer<typeof marketplace>;

export const ReplacementManifestId = z.string().regex(/^[0-9a-f]{24}$/);

export const MarketplaceProvider = z.object({
  placement: z.literal('marketplace'),
  management: z.literal('hidden'),
});

export function matchesMarketplace(
  config: MarketplaceConfig | undefined,
  manifest: AppManifest,
): boolean {
  return (
    config?.appId === manifest.id &&
    config.manifestUrl === manifest.manifest_url &&
    config.publicKey === manifest.identity_key.x
  );
}
