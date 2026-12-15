import type { AppPermissionKey } from '@tryghost/app-contracts';
import type { PublicKeyJwk } from './keys.ts';

export type { SignedManifest } from '@tryghost/app-contracts/identity';
export type { ManifestError } from '@tryghost/app-contracts/manifest';

// ManifestSource and AppManifest are written out, as the contracts infer theirs from zod, so
// the declarations an app installs need nothing but these. Scopes are typed from the scope
// registry, which is plain types, so only the registry's permission keys type-check.

/**
 * What `ghost-app.json` holds: the manifest, without the fields the tooling adds when it
 * signs. See the SDK's README for each field's rules.
 */
export interface ManifestSource {
  id: string;
  name: string;
  description: string;
  author: { name: string; url: string };
  accent_color: string;
  icon: { name: string } | { url: string };
  surfaces: { type: 'admin_page'; url: string }[];
  /** The permission keys the app needs, such as `["post:browse", "post:edit"]`. `[]` asks for nothing. */
  scopes: AppPermissionKey[];
  /** Permission keys the app can do without. Ghost ignores them until optional scopes arrive. */
  optional_scopes?: AppPermissionKey[];
  /** The oldest Ghost the app runs on, as `major.minor`, such as `"7.4"`. */
  min_ghost_version?: string;
}

/** A manifest as Ghost reads it from a signed manifest, with every path resolved. */
export interface AppManifest extends ManifestSource {
  manifest_url: string;
  identity_key: PublicKeyJwk;
  backend_key: PublicKeyJwk;
  development: boolean;
}
