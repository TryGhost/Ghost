import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import type { Knex } from 'knex';
import { z } from 'zod';
import { resources, fields, values } from './schema';
import {
  check,
  duringReview,
  etag,
  identifier,
  match,
  output,
  publicKey,
  parseStoredOutput,
  publication,
  grants,
  unpack,
  type Approval,
  type Grant,
} from './policy';

const apps: typeof import('../../../core/server/services/app-installations').default =
  require('../../../core/server/services/app-installations').default;

// Reconnecting a namespace should neither evict another app nor prevent
// recovery of private data. Explicit competing writes still return 409.
async function reclaim(trx: Knex, id: string, app: string) {
  const stored = await trx(values('site')).where({ namespace: app, field_key: publicKey }).first();
  if (
    !stored ||
    stored.claim_conflict ||
    !parseStoredOutput(stored.value_text)?.well_known?.[publication]
  ) {
    return;
  }
  try {
    await trx('probe_policy').where({ installation: id }).update({ claim: publication });
  } catch (error) {
    if ((error as { code?: string }).code !== 'ER_DUP_ENTRY') {
      throw error;
    }
    await trx(values('site'))
      .where({ namespace: app, field_key: publicKey })
      .update({ claim_conflict: true });
  }
}

export function lifecycle(db: Knex, userId: string) {
  const owner = { actor: { type: 'user' as const, id: userId } };
  return {
    async install(
      manifestUrl: string,
      approval: Approval,
      recovery: 'normal' | 'accept-transfer' = 'normal',
    ) {
      const { digest } = await apps.service.preview(manifestUrl);
      return db.transaction(async (trx) => {
        const { id } = await apps.service.create(owner, { manifestUrl, digest }, trx);
        const row = await trx('app_installations').where({ id }).first();
        check(row, 409, 'INSTALL_FAILED');
        const app: string = row.app_id;
        for (const r of resources) {
          const previous = await trx(fields(r) + ' as f')
            .join('app_installations as old', 'old.id', 'f.holder')
            .where('f.namespace', app)
            .select('old.identity_key_thumbprint as signer', 'old.status')
            .forUpdate();
          check(
            previous.every(
              (old) =>
                old.status === 'uninstalled' &&
                (old.signer === row.identity_key_thumbprint || recovery === 'accept-transfer'),
            ),
            409,
            'TRANSFER_REQUIRES_APPROVAL',
          );
          await trx(fields(r)).where({ namespace: app }).update({ holder: id });
        }
        await trx('probe_policy').insert({
          installation: id,
          approval: JSON.stringify(approval),
        });
        if (approval.verification) {
          await reclaim(trx, id, app);
        }
        return { id, app };
      });
    },
    async uninstall(id: string, purge = false) {
      await db.transaction(async (trx) => {
        await apps.service.uninstall(owner, id, trx);
        for (const r of resources) {
          const owned = trx(fields(r)).where({ holder: id });
          if (!purge) {
            owned.where('retention', 'installation');
          }
          await owned.del();
        }
        for (const table of ['probe_subs', 'probe_secrets', 'probe_policy']) {
          await trx(table).where({ installation: id }).del();
        }
      });
    },
    // A publisher may come back to cleanup later. Never purge by app ID:
    // a replacement may already hold these definitions.
    async purgeRetired(id: string) {
      await db.transaction(async (trx) => {
        const old = await trx('app_installations').where({ id }).first();
        check(old?.status === 'uninstalled', 409, 'STILL_INSTALLED');
        for (const resource of resources) {
          await trx(fields(resource)).where({ holder: id }).del();
        }
      });
    },
    // During review the input is a proposal. On approval or reversion the caller
    // supplies the full effective grant. A block always suppresses public output.
    async change(
      id: string,
      approval: Approval,
      state: 'active' | 'blocked' | 'suspended' = 'active',
    ) {
      await db.transaction(async (trx) => {
        const row = await trx('app_installations').where({ id }).forUpdate().first();
        check(row?.current_app_id, 409, 'RETIRED');
        const prior = await trx('probe_policy').where({ installation: id }).forUpdate().first();
        const previous: Approval = JSON.parse(prior.approval);
        // Losing a readable section makes a complete snapshot undeliverable.
        // Changes to the render policy alone don't change backend read access.
        const paused = state !== 'active';
        const lostSections = [];
        if (previous.metadata && !approval.metadata) {
          lostSections.push('$.web_metadata');
        }
        if (previous.injection && !approval.injection) {
          lostSections.push('$.code_injection');
        }
        const subs = () => trx('probe_subs').where({ installation: id });
        if (paused || lostSections.length) {
          const queue = trx('probe_deletions').whereIn('subscription', subs().select('id'));
          if (!paused) {
            queue.whereRaw(
              "IF(JSON_VALID(snapshot),JSON_CONTAINS_PATH(snapshot, 'one', " +
                lostSections.map(() => '?').join(',') +
                '),true)',
              lostSections,
            );
          }
          await queue.update({ snapshot: null });
        }
        // A break in authority ends the old subscriptions. Preserve only the
        // selected names and gap markers, never deliverable content.
        const interrupted = paused && row.status === 'active' && !prior.blocked;
        const refreshed = interrupted && (await subs().update({ id: trx.raw('UUID()') }));
        const effective = state === 'suspended' ? duringReview(previous, approval) : approval;
        const keepClaim = state !== 'blocked' && effective.verification;
        await trx('app_installations')
          .where({ id })
          .update({ status: state === 'suspended' ? 'suspended' : 'active' });

        await trx('probe_policy')
          .where({ installation: id })
          .update({
            blocked: state === 'blocked',
            approval: JSON.stringify(effective),
            claim: keepClaim ? prior.claim : null,
            revision: prior.revision + (refreshed ? 1 : 0),
          });
        if (!paused && effective.verification && !prior.claim) {
          await reclaim(trx, id, row.app_id);
        }
      });
    },
  };
}

export type Keys = { current: string; keys: Map<string, Buffer> };
export async function secrets(
  trx: Knex,
  g: Grant,
  keys: Keys,
  method: string,
  name: string | undefined,
  body: unknown,
) {
  const installation = g.installation;
  const rows = () => trx('probe_secrets').where({ installation });
  if (!name) {
    check(method === 'GET', 405, 'METHOD');
    return { names: await rows().orderBy('name').pluck('name') };
  }
  identifier.parse(name);
  if (method === 'DELETE') {
    await rows().where({ name }).del();
    return { removed: true };
  }
  if (method === 'PUT') {
    const { value } = z.strictObject({ value: z.string().min(1).max(8192) }).parse(body);
    const version = keys.current;
    const secret = keys.keys.get(version);
    check(secret, 503, 'KEY_UNAVAILABLE');
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', secret, nonce);
    cipher.setAAD(Buffer.from(JSON.stringify([installation, name, version])));
    const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    const envelope = JSON.stringify({
      version,
      bytes: Buffer.concat([nonce, cipher.getAuthTag(), encrypted]).toString('base64'),
    });
    await trx('probe_secrets')
      .insert({ installation, name, envelope })
      .onConflict(['installation', 'name'])
      .merge(['envelope']);
    return { set: true };
  }
  const row = await rows().where({ name }).first();
  check(row, 404, 'UNKNOWN_SECRET');
  const { version, bytes } = JSON.parse(row.envelope);
  const secret = keys.keys.get(version);
  check(secret, 503, 'KEY_UNAVAILABLE');
  const buffer = Buffer.from(bytes, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', secret, buffer.subarray(0, 12));
  decipher.setAuthTag(buffer.subarray(12, 28));
  decipher.setAAD(Buffer.from(JSON.stringify([installation, name, version])));
  try {
    return {
      value: Buffer.concat([decipher.update(buffer.subarray(28)), decipher.final()]).toString(
        'utf8',
      ),
    };
  } catch {
    throw Object.assign(new Error('Invalid secret'), { status: 503, code: 'INVALID_ENVELOPE' });
  }
}

export async function subscriptions(
  trx: Knex,
  g: Grant,
  body: unknown,
  expected: string | undefined,
) {
  const installation = g.installation;
  const rows = () => trx('probe_subs').where({ installation });
  const list = () => rows().select('id', 'topic as event').orderBy('topic');
  let revision = g.revision;
  const tag = () => etag(installation, 'subscriptions', revision);
  if (body !== undefined) {
    check(expected && expected !== '*', 428, 'REVISION_REQUIRED');
    match(tag(), expected);
    const { events } = z
      .strictObject({
        events: z.array(
          z.strictObject({
            event: z.enum(['post.deleted', 'page.deleted', 'post.published', 'post.edited']),
          }),
        ),
      })
      .parse(body);
    const names = events.map((item) => item.event);
    check(new Set(names).size === names.length, 422, 'DUPLICATE_TOPIC');
    check(!names.length || g.scopes.includes('post:read'), 403, 'READ_REQUIRED');
    const previous: string[] = await rows().pluck('topic');
    const changed = names.filter((name) => !previous.includes(name));
    const removed = previous.filter((name) => !names.some((n) => n === name));
    if (removed.length) {
      await rows().whereIn('topic', removed).del();
    }
    if (changed.length) {
      await trx('probe_subs').insert(
        changed.map((topic) => ({ installation, topic, id: randomUUID() })),
      );
    }
    if (removed.length || changed.length) {
      revision += 1;
      await trx('probe_policy').where({ installation }).update({ revision });
    }
  }
  return { tag: tag(), data: { events: await list() } };
}

// The stored payload is complete. Never rebuild a retry from today's field types.
const deletion = output.omit({ well_known: true }).extend({
  reason: z.literal('deleted'),
  metafields: z.record(identifier, z.union([z.boolean(), z.string()])),
});

function parseSnapshot(raw: string) {
  try {
    return deletion.safeParse(JSON.parse(raw)).data;
  } catch {
    return undefined;
  }
}

// The events spike owns delivery. This is the payload boundary at dispatch time.
export async function pending(db: Knex, id: string) {
  const row = await grants(db).where('p.installation', id).first();
  if (!row) {
    return [];
  }
  const g = unpack(row);
  if (!g.scopes.includes('post:read')) {
    return [];
  }
  const queued = await db('probe_deletions as d')
    .join('probe_subs as s', 'd.subscription', 's.id')
    .where({ 's.installation': id })
    .whereNotNull('d.snapshot')
    .select('d.*', 's.topic')
    .orderBy('d.id');
  const messages = [];
  for (const entry of queued) {
    const snapshot = parseSnapshot(entry.snapshot);
    if (
      !snapshot ||
      (snapshot.web_metadata && !g.metadata) ||
      (snapshot.code_injection && !g.injection)
    ) {
      await db('probe_deletions').where({ id: entry.id }).update({ snapshot: null });
      continue;
    }
    messages.push({ id: entry.post_id, topic: entry.topic, deletion: snapshot });
  }
  return messages;
}
