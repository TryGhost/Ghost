import { APP_SCOPES, type AppScope } from '@tryghost/app-contracts';
import {
  AppScopesSchema,
  SURFACE_TYPES_SINCE,
  isOlderThan,
  type AppManifest,
  type ManifestError,
} from '@tryghost/app-contracts/manifest';

/** The Ghost that added each scope and surface type newer than 7.0. */
export interface AddedIn {
  scopes: Readonly<Record<string, string | undefined>>;
  surfaces: Readonly<Record<string, string | undefined>>;
}

const ADDED_IN: AddedIn = {
  scopes: Object.fromEntries(
    Object.entries(APP_SCOPES as Record<string, AppScope>).map(([key, { since }]) => [key, since]),
  ),
  surfaces: SURFACE_TYPES_SINCE,
};

/** What signing refuses beyond what Ghost does, and what it only warns about. */
export interface SourceCheck {
  errors: ManifestError[];
  warnings: ManifestError[];
}

const UPDATE_HINT = 'Check the spelling, or update @tryghost/app-sdk if a newer Ghost added it';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const typeOf = (entry: unknown) =>
  isRecord(entry) && typeof entry.type === 'string' ? entry.type : undefined;

/**
 * Checks the readable manifest against what Ghost read from it, which leaves out what Ghost
 * doesn't know, such as a misspelt field. Also checks scopes and surfaces against
 * `min_ghost_version`.
 */
export function checkSource(
  source: Record<string, unknown>,
  manifest: AppManifest,
  addedIn: AddedIn = ADDED_IN,
): SourceCheck {
  const { optional_scopes: optionalScopes, ...rest } = source;
  const errors = [...leftOut(rest, manifest), ...optionalScopeProblems(optionalScopes)];
  const warnings: ManifestError[] = [];

  const floor = manifest.min_ghost_version ?? '0.0';
  const laterThanFloor = (since: string | undefined): since is string =>
    since !== undefined && isOlderThan(floor, since);

  if (Array.isArray(source.scopes)) {
    source.scopes.forEach((key, index) => {
      const since = typeof key === 'string' ? addedIn.scopes[key] : undefined;
      if (laterThanFloor(since)) {
        errors.push({
          path: `scopes[${index}]`,
          message: `Expected min_ghost_version of ${since} or later, as earlier versions of Ghost refuse an app that asks for ${String(key)}`,
        });
      }
    });
  }

  const readTypes = new Set<string>(manifest.surfaces.map(({ type }) => type));
  const added = (Array.isArray(source.surfaces) ? source.surfaces : []).flatMap((entry, index) => {
    const type = typeOf(entry);
    const since = type && readTypes.has(type) ? addedIn.surfaces[type] : undefined;
    return laterThanFloor(since) ? [{ index, type: type!, since }] : [];
  });
  if (added.length > 0 && added.length === readTypes.size) {
    const earliest = added.map(({ since }) => since).sort(compareMinors)[0];
    errors.push({
      path: 'surfaces',
      message: `Expected min_ghost_version of ${earliest} or later, as earlier versions of Ghost don't know ${readTypes.size === 1 ? 'this surface' : 'any of these surfaces'} and refuse the app`,
    });
  } else {
    for (const { index, type, since } of added) {
      warnings.push({
        path: `surfaces[${index}]`,
        message: `Ghost ${since} added ${type} surfaces, so earlier versions leave this one out. To require it, set min_ghost_version to ${since}`,
      });
    }
  }

  return { errors, warnings };
}

function compareMinors(a: string, b: string): number {
  return isOlderThan(a, b) ? -1 : isOlderThan(b, a) ? 1 : 0;
}

/** Every field in `source` that Ghost left out of `read`, by its path. */
function leftOut(source: unknown, read: unknown, path = ''): ManifestError[] {
  if (!isRecord(source) || !isRecord(read)) {
    return [];
  }
  return Object.entries(source).flatMap(([key, value]) => {
    const at = path ? `${path}.${key}` : key;
    if (!Object.hasOwn(read, key)) {
      return [
        {
          path: at,
          message: `Expected a field Ghost knows. ${UPDATE_HINT}`,
        },
      ];
    }
    if (at === 'surfaces' && Array.isArray(value) && Array.isArray(read[key])) {
      return surfacesLeftOut(value, read[key]);
    }
    return leftOut(value, read[key], at);
  });
}

// Matched by type, not position: Ghost drops unknown types and allows one of each.
function surfacesLeftOut(source: unknown[], read: unknown[]): ManifestError[] {
  return source.flatMap((entry, index) => {
    const type = typeOf(entry);
    const match = read.find((surface) => typeOf(surface) === type);
    if (match === undefined) {
      return [
        {
          path: `surfaces[${index}]`,
          message: `Expected a surface type Ghost knows. ${UPDATE_HINT}`,
        },
      ];
    }
    return leftOut(entry, match, `surfaces[${index}]`);
  });
}

// Ghost doesn't read `optional_scopes` yet, so signing holds it to the rules for `scopes`.
function optionalScopeProblems(optional: unknown): ManifestError[] {
  if (optional === undefined) {
    return [];
  }
  const result = AppScopesSchema.safeParse(optional);
  return result.success
    ? []
    : result.error.issues.map(({ path, message }) => ({
        path: `optional_scopes${path.map((index) => `[${String(index)}]`).join('')}`,
        message,
      }));
}
