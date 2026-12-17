import { createHash } from 'node:crypto';
import type { Knex } from 'knex';
import { z } from 'zod';

export function check(value: unknown, status: number, code: string): asserts value {
  if (!value) {
    throw Object.assign(new Error(code), { status, code });
  }
}

export const identifier = z
  .string()
  .regex(/^[a-z][a-z0-9_]{0,63}$/)
  .refine((k) => k !== 'constructor');
export const objectId = z.string().regex(/^[a-f0-9]{24}$/);
export const publication = 'site.standard.publication';
export const documentRel = 'site.standard.document';
export type Approval = {
  metadata: boolean;
  injection: boolean;
  verification: boolean;
  origins: string[];
};
export type Grant = Approval & {
  installation: string;
  app: string;
  origin: string;
  scopes: string[];
  revision: number;
};
export type Actor = { installation: string } & (
  | { kind: 'backend' }
  | { kind: 'frame' | 'exchange'; user: string }
);

// Future public capabilities are held beside the approved manifest in the test.
// Always consult the actual installation status and current manifest for ordinary scopes.
function approvedInstallations(db: Knex) {
  return db('app_installations as a')
    .join('app_installation_manifests as m', 'a.manifest_id', 'm.id')
    .join('probe_policy as p', 'p.installation', 'a.id')
    .where('p.blocked', false)
    .select('p.installation', 'a.current_app_id as app', 'm.manifest', 'p.approval', 'p.revision');
}

export function grants(db: Knex) {
  return approvedInstallations(db).where('a.status', 'active');
}

// Ghost can render saved output during review. App callers still need an active installation.
export function renderGrants(db: Knex) {
  return approvedInstallations(db).whereIn('a.status', ['active', 'suspended']);
}

export function duringReview(approved: Approval, proposed: Approval): Approval {
  return {
    metadata: approved.metadata && proposed.metadata,
    injection: approved.injection && proposed.injection,
    verification: approved.verification && proposed.verification,
    origins: approved.origins.filter((origin) => proposed.origins.includes(origin)),
  };
}

export function unpack(row: {
  installation: string;
  app: string;
  manifest: string;
  approval: string;
  revision: number;
}): Grant {
  const { scopes, manifest_url } = JSON.parse(row.manifest);
  return {
    ...JSON.parse(row.approval),
    installation: row.installation,
    app: row.app,
    origin: new URL(manifest_url).origin,
    scopes,
    revision: row.revision,
  };
}
export function etag(...parts: unknown[]) {
  return '"' + createHash('sha256').update(JSON.stringify(parts)).digest('base64url') + '"';
}
export function match(actual: string, expected: string | undefined) {
  if (expected !== undefined) {
    check(expected === actual || expected === '*', 412, 'PRECONDITION_FAILED');
  }
}

// A deliberately small set of typed claims. The relation determines the URI scheme
// and collection. Arbitrary attributes and raw tags have no representation.
const uri = (collection: string) =>
  z
    .string()
    .max(512)
    .refine(
      (value) =>
        /^at:\/\/did:[a-z0-9]+:[A-Za-z0-9.:%_-]+\/[a-z.]+\/[a-zA-Z0-9_.:~-]+$/.test(value) &&
        value.split('/')[3] === collection,
    );
const link = (rel: typeof publication | typeof documentRel) =>
  z.strictObject({ rel: z.literal(rel), href: uri(rel) });
const asset = z
  .string()
  .max(2048)
  .url()
  .refine((raw) => {
    const url = URL.parse(raw);
    return url?.protocol === 'https:' && !url.username && !url.password && url.href === raw;
  });
const attributes = z
  .record(z.string().regex(/^data-[a-z][a-z0-9-]{0,40}$/), z.string().max(255))
  .refine((attrs) => Object.keys(attrs).length <= 12);
export const output = z.strictObject({
  web_metadata: z
    .strictObject({
      meta: z
        .array(
          z.strictObject({
            name: z.literal('theme-color'),
            content: z.string().regex(/^#[0-9a-f]{6}$/i),
          }),
        )
        .max(1)
        .optional(),
      links: z
        .array(z.union([link(publication), link(documentRel)]))
        .max(1)
        .optional(),
    })
    .optional(),
  code_injection: z
    .strictObject({
      scripts: z
        .array(
          z.strictObject({
            src: asset,
            placement: z.enum(['head', 'foot']),
            attributes: attributes.optional(),
          }),
        )
        .max(5)
        .optional(),
      stylesheets: z
        .array(z.strictObject({ href: asset }))
        .max(5)
        .optional(),
    })
    .optional(),
  well_known: z.strictObject({ [publication]: uri(publication).nullable() }).optional(),
});
export type Output = z.infer<typeof output>;

// A future schema change or corrupt row must not break the publisher's page.
export function parseStoredOutput(raw: string): Output | undefined {
  try {
    return output.safeParse(JSON.parse(raw)).data;
  } catch {
    return undefined;
  }
}
export const patchSchema = output.extend({
  metafields: z.record(identifier, z.unknown()).optional(),
});
export const publicKey = '$output';
export function allowed(grant: Grant, url: string) {
  const origin = new URL(url).origin;
  return origin === grant.origin || grant.origins.includes(origin);
}

export function mergeOutput(existing: Output, patch: Output, grant: Grant, site: boolean): Output {
  const next = { ...existing };
  if (patch.web_metadata) {
    check(grant.metadata, 403, 'METADATA_REQUIRED');
    for (const entry of patch.web_metadata.links ?? []) {
      check(entry.rel === (site ? publication : documentRel), 422, 'INVALID_TARGET');
    }
    next.web_metadata = { ...existing.web_metadata, ...patch.web_metadata };
  }
  if (patch.code_injection) {
    check(grant.injection, 403, 'INJECTION_REQUIRED');
    for (const item of [
      ...(patch.code_injection.scripts ?? []),
      ...(patch.code_injection.stylesheets ?? []),
    ]) {
      check(allowed(grant, 'src' in item ? item.src : item.href), 403, 'ORIGIN_NOT_APPROVED');
    }
    next.code_injection = { ...existing.code_injection, ...patch.code_injection };
  }
  if (patch.well_known) {
    check(site && grant.verification, 403, 'SITE_VERIFICATION_REQUIRED');
    next.well_known = { ...existing.well_known, ...patch.well_known };
    if (next.well_known[publication] === null) {
      delete next.well_known;
    }
  }
  check(Buffer.byteLength(JSON.stringify(next)) <= 32 * 1024, 413, 'OUTPUT_TOO_LARGE');
  return next;
}

export function visible(value: Output, grant: Grant): Output {
  return {
    ...(grant.metadata && value.web_metadata && { web_metadata: value.web_metadata }),
    ...(grant.injection && value.code_injection && { code_injection: value.code_injection }),
    ...(grant.verification && value.well_known && { well_known: value.well_known }),
  };
}
