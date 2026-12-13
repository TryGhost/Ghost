/**
 * The app manifest: what an app tells Ghost about itself, and what a publisher agrees to
 * when installing it.
 *
 * Ghost core checks the address a manifest is read from with `parseManifestUrl` before
 * fetching it, validates every manifest it accepts with `parseManifest`, and reads one it
 * has kept back with `AppManifestSchema`. Admin parses none: it acts on what the Admin API
 * hands over, and re-checks only the rule that keeps an app's page off Ghost's own hosts,
 * `isGhostHost`, as the site's or Admin's URL can change after a manifest was accepted, and
 * an older Ghost refused only their exact origins.
 *
 * The format is unversioned: Ghost leaves out fields it doesn't know, and an app that needs a
 * later Ghost says so in `min_ghost_version`.
 */

export { AppScopesSchema } from './scopes-schema.ts';
export {
  ManifestChangeSchema,
  type ScopeChange,
  type FieldChange,
  type ManifestChange,
} from './changes-schema.ts';
export { compareManifests, type ManifestComparison } from './compare.ts';
export { isGhostHost } from './ghost-host.ts';
export { APP_ID_MAX_LENGTH, isValidAppId } from './id.ts';
export type { AppIcon } from './icon.ts';
export type { PublicKeyJwk } from './keys.ts';
export { URL_MAX_LENGTH } from './limits.ts';
export {
  formatManifestErrors,
  parseManifest,
  parseManifestUrl,
  type ManifestError,
  type ParseManifestOptions,
  type ParseManifestResult,
  type ParseManifestUrlResult,
} from './parse.ts';
export {
  AppManifestSchema,
  type AppManifest,
  type AppSurface,
  type AppSurfaceType,
} from './schema.ts';
export { isLocalhost } from './localhost.ts';
export { isOlderThan } from './ghost-version.ts';
export { SURFACE_TYPES_SINCE } from './surfaces.ts';
export { appPageUrl, movedBetween, servedFrom, type AppMove } from './served-from.ts';
