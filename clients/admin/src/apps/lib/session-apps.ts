import type { DiscoveredApp } from '@tryghost/app-contracts/bridge';
import { AppManifestSchema } from '@tryghost/app-contracts/manifest';
import { z } from 'zod';

// Read only the fields Admin uses to resolve an app and check the caller's grant.
// Keep the manifest ID and public key rules identical to those used at installation.
export const SessionAppsSchema = z.object({
  app_installations: z.array(
    z.object({
      id: z.string().min(1),
      app_id: AppManifestSchema.shape.id,
      status: z.enum(['active', 'suspended', 'uninstalled', 'disabled', 'blocked']),
      provider: z.object({ management: z.enum(['readonly', 'hidden', 'optional']) }).optional(),
      session_revision: z.int().nonnegative(),
      manifest: z.object({
        identity_key: AppManifestSchema.shape.identity_key,
        name: AppManifestSchema.shape.name,
        icon: AppManifestSchema.shape.icon,
      }),
    }),
  ),
});

type Installation = z.infer<typeof SessionAppsSchema>['app_installations'][number];

type Discoverable = Installation & { status: DiscoveredApp['status'] };

export type CheckedSession = {
  caller: Installation & { status: 'active' };
  installations: Discoverable[];
};

// Apply the same visibility rule for navigation and discovery before matching a public ID.
export function isDiscoverable(app: Installation): app is Discoverable {
  return (
    app.provider?.management !== 'hidden' && (app.status === 'active' || app.status === 'suspended')
  );
}

// Only this projection can leave Admin through the discovery bridge.
export function discover(app: Discoverable): DiscoveredApp {
  return {
    app_id: app.app_id,
    name: app.manifest.name,
    icon: app.manifest.icon,
    status: app.status,
  };
}
