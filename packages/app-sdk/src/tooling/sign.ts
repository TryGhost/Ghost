import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import type { AppFailureCode } from '@tryghost/app-contracts';
import {
  SIGNED_MANIFEST_MAX_BYTES,
  parseJsonText,
  signManifest,
} from '@tryghost/app-contracts/identity';
import {
  formatManifestErrors,
  parseManifest,
  parseManifestUrl,
} from '@tryghost/app-contracts/manifest';

import {
  publicKeyOf,
  readKey,
  readSigningKeys,
  type PrivateKeyJwk,
  type PublicKeyJwk,
  type ReadKeysOptions,
} from './keys.ts';
import { UNKNOWN_GHOST_URL } from '../shared/manifest.ts';
import { checkSource } from './check.ts';
import type { ManifestError, SignedManifest } from './types.ts';

/** The readable manifest a project keeps, which the tooling signs. */
export const MANIFEST_FILE = 'ghost-app.json';

/** The fields the tooling adds, which `ghost-app.json` mustn't set. */
const ADDED_FIELDS = ['manifest_url', 'identity_key', 'backend_key', 'development'] as const;

export interface SignOptions {
  /** The address the signed manifest will be served from, which it names as its own. */
  manifestUrl: string;
  identityKey: PrivateKeyJwk;
  /** Only its public half goes in the manifest. */
  backendKey: PrivateKeyJwk | PublicKeyJwk;
  /** Whether this is a development build, as it must be when any URL is on localhost. */
  development: boolean;
}

export type SignResult =
  | {
      success: true;
      signed: SignedManifest;
      /** The manifest as signed, with the fields the tooling added. */
      manifest: Record<string, unknown>;
      /** Surfaces newer than `min_ghost_version`, which earlier Ghosts leave out. */
      warnings: ManifestError[];
    }
  | {
      success: false;
      /**
       * As Ghost would refuse it: `APP_MANIFEST_INVALID`, `APP_MANIFEST_URL_INVALID`, or
       * `APP_MANIFEST_TOO_LARGE` for one larger than Ghost fetches. `APP_MANIFEST_INVALID` also
       * covers the SDK's own checks, listed on `signAppManifest`.
       */
      code: 'APP_MANIFEST_INVALID' | 'APP_MANIFEST_URL_INVALID' | 'APP_MANIFEST_TOO_LARGE';
      errors: ManifestError[];
    };

// Never if a code here stops being one Ghost answers with, so `refuse` stops compiling.
type Refusal = Extract<SignResult, { success: false; code: AppFailureCode }>;

const refuse = (code: Refusal['code'], message: string, path = ''): Refusal => ({
  success: false,
  code,
  errors: [{ path, message }],
});

/**
 * Adds the manifest URL, both public keys and the development flag to a manifest, and signs it
 * with the identity key, unless Ghost would refuse it. It also refuses a field or surface type
 * Ghost would leave out, a scope newer than `min_ghost_version`, or only surfaces newer than it.
 * One newer surface among others comes back as a warning.
 */
export async function signAppManifest(source: unknown, options: SignOptions): Promise<SignResult> {
  // A JWK carries both halves, so one passed in, rather than read from a file, could pair a
  // private half with another key's public half. The manifest would name a key that didn't sign
  // it, or one the backend can't answer for, and Ghost would refuse it. That's the caller's
  // mistake, so it throws.
  await readKey(JSON.stringify(options.identityKey), 'identityKey');
  if ('d' in options.backendKey) {
    await readKey(JSON.stringify(options.backendKey), 'backendKey');
  }
  // Ghost's own hosts are the one rule only a site knows, so a name no site has stands in.
  const address = parseManifestUrl(options.manifestUrl, {
    ghostUrls: [UNKNOWN_GHOST_URL],
    allowLocalhost: true,
  });
  if (!address.success) {
    return refuse('APP_MANIFEST_URL_INVALID', address.error);
  }
  if (typeof source !== 'object' || source === null || Array.isArray(source)) {
    return refuse('APP_MANIFEST_INVALID', 'Expected the manifest as a JSON object');
  }
  // The fields signing adds can't come from the file, or the file could name other keys.
  const added = ADDED_FIELDS.filter((field) => field in source);
  if (added.length > 0) {
    return {
      success: false,
      code: 'APP_MANIFEST_INVALID',
      errors: added.map((field) => ({
        path: field,
        message: `Leave ${field} out: it's added when the manifest is signed`,
      })),
    };
  }

  const manifest = {
    ...source,
    manifest_url: address.manifestUrl,
    identity_key: publicKeyOf(options.identityKey),
    backend_key: publicKeyOf(options.backendKey),
    development: options.development,
  };
  // Checked by the rules Ghost applies, so a manifest Ghost would refuse is never signed, and
  // the result lists every problem by the path to its field.
  const parsed = parseManifest(manifest, {
    manifestUrl: address.manifestUrl,
    ghostUrls: [UNKNOWN_GHOST_URL],
    allowLocalhost: true,
    ghostVersion: null,
  });
  if (!parsed.success) {
    // A mismatch can't happen, as the manifest URL was just set; any failure is invalid.
    return { success: false, code: 'APP_MANIFEST_INVALID', errors: parsed.errors };
  }
  const { errors, warnings } = checkSource(manifest, parsed.manifest);
  if (errors.length > 0) {
    return { success: false, code: 'APP_MANIFEST_INVALID', errors };
  }

  const signed = await signManifest(JSON.stringify(manifest), options.identityKey);
  // A valid manifest is far smaller than Ghost stores, but the payload keeps whatever the file
  // had, such as text Ghost trims, so it can still be larger than Ghost fetches.
  if (new TextEncoder().encode(serialiseSigned(signed)).byteLength > SIGNED_MANIFEST_MAX_BYTES) {
    return refuse(
      'APP_MANIFEST_TOO_LARGE',
      `Expected a signed manifest of at most ${Math.floor(SIGNED_MANIFEST_MAX_BYTES / 1024)} KB`,
    );
  }
  return { success: true, signed, manifest, warnings };
}

/** A manifest's problems, one per line, as `path: message`, as Ghost lists them. */
export function formatErrors(errors: readonly ManifestError[]): string {
  return formatManifestErrors(errors, '\n');
}

/** A signed manifest as the CLI and the Vite plugin write it to a file. */
export function serialiseSigned(signed: SignedManifest): string {
  return `${JSON.stringify(signed, null, 2)}\n`;
}

/** Reads `ghost-app.json`, or another readable manifest, as JSON. */
export async function readManifestSource(file: string): Promise<unknown> {
  const text = await readFile(file, 'utf8');
  try {
    return parseJsonText(text);
  } catch (error) {
    throw new Error(`${file} isn't JSON: ${(error as Error).message}`, { cause: error });
  }
}

export interface SignProjectOptions extends ReadKeysOptions {
  manifestUrl: string;
  /** The readable manifest, relative to `root`. `ghost-app.json` by default. */
  manifestFile?: string;
}

/** Signs a project's `ghost-app.json` for a manifest URL with the mode's keys. */
export async function signProject({
  root,
  mode,
  env,
  manifestUrl,
  manifestFile = MANIFEST_FILE,
}: SignProjectOptions): Promise<SignResult> {
  // Resolved, so an absolute path is taken as it is.
  const source = await readManifestSource(resolve(root, manifestFile));
  // Keys are read, never created: a missing one throws with how to create it.
  const keys = await readSigningKeys({ root, mode, env });
  return signAppManifest(source, { manifestUrl, ...keys, development: mode === 'development' });
}
