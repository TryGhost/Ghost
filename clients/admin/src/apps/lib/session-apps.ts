import { AppManifestSchema } from '@tryghost/app-contracts/manifest';
import { z } from 'zod';

// Read only the fields Admin uses to resolve an app and check the caller's grant.
// Keep the manifest ID and public key rules identical to those used at installation.
export const SessionAppsSchema = z.object({
  app_installations: z.array(
    z.object({
      id: z.string().min(1),
      app_id: AppManifestSchema.shape.id,
      status: z.enum(['active', 'suspended', 'uninstalled']),
      session_revision: z.int().nonnegative(),
      manifest: z.object({ identity_key: AppManifestSchema.shape.identity_key }),
    }),
  ),
});
