import { randomUUID } from 'node:crypto';
import { issueTestAppToken } from '../app-installations';
import type { Knex } from 'knex';
import { catalogue } from './capture';
import { destination, origin, type Message, type Purpose, type Wire } from './wire';

const appInstallations: typeof import('../../../core/server/services/app-installations').default =
  require('../../../core/server/services/app-installations').default;
const {
  AppInstallationsRepository,
}: typeof import('../../../core/server/services/app-installations/app-installations-repository') = require('../../../core/server/services/app-installations/app-installations-repository');

async function grant(db: Knex, installation: string, thumbprint: string) {
  const access = await new AppInstallationsRepository(db).findAccess(installation);
  if (access?.status !== 'active') {
    return null;
  }
  const current = await db('app_installations as a')
    .join('app_installation_manifests as m', 'a.manifest_id', 'm.id')
    .where('a.id', installation)
    .first('m.manifest_url', 'm.backend_key_thumbprint');
  return current?.backend_key_thumbprint === thumbprint &&
    new URL(current.manifest_url).origin === origin
    ? access.scopes
    : null;
}

class InvalidSelection extends Error {}

async function replace(
  trx: Knex.Transaction,
  installation: string,
  events: unknown,
  scopes: readonly string[],
) {
  if (
    !Array.isArray(events) ||
    events.some((item) => !item || typeof item.event !== 'string' || Object.keys(item).length !== 1)
  ) {
    throw new InvalidSelection('Invalid event selection');
  }
  const names: string[] = events.map((item) => item.event);
  if (
    new Set(names).size !== names.length ||
    !names.every((name) => scopes.includes(catalogue.get(name) ?? ''))
  ) {
    throw new InvalidSelection('Unknown, duplicate or unapproved event');
  }
  const previous: string[] = await trx('spike_subs').where({ installation }).pluck('topic');
  const removed = previous.filter((name) => !names.includes(name));
  const added = names.filter((name) => !previous.includes(name));
  if (removed.length) {
    for (const table of ['spike_outbox', 'spike_subs']) {
      await trx(table).where({ installation }).whereIn('topic', removed).delete();
    }
  }
  if (added.length) {
    await trx('spike_subs').insert(
      added.map((topic) => ({
        installation,
        topic,
        permission: catalogue.get(topic),
        id: randomUUID(),
      })),
    );
  }
  if (added.length || removed.length) {
    await trx('spike_targets').where({ installation }).increment('revision');
  }
}

export function platform(db: Knex, thumbprint: string, userId: string) {
  const owner = { actor: { type: 'user' as const, id: userId } };
  const manifestUrl = origin + '/ghost-app.json';
  return {
    async install(wire: Wire, handshake = true) {
      const { digest } = await appInstallations.service.preview(manifestUrl);
      return db.transaction(async (trx) => {
        // Use the real allocated ID, still invisible outside the transaction.
        // Production would reserve the ID before opening this transaction.
        const { id: installation } = await appInstallations.service.create(
          owner,
          { manifestUrl, digest },
          trx,
        );
        const scopes = await grant(trx, installation, thumbprint);
        if (!scopes) {
          throw new Error('Untrusted app');
        }
        let events: unknown = [];
        if (handshake) {
          const result = await wire.notify(destination, 'install', { installation });
          if (!result.ok) {
            throw new Error('Install refused: ' + (await result.text()));
          }
          const answer = result.status === 204 ? {} : await result.json();
          if (
            !answer ||
            typeof answer !== 'object' ||
            Array.isArray(answer) ||
            Object.keys(answer).some((key) => key !== 'events')
          ) {
            throw new InvalidSelection('Invalid handshake response');
          }
          events = 'events' in answer ? answer.events : [];
        }
        await trx('spike_boundary').where({ id: 1 }).forUpdate().first();
        await trx('spike_targets').insert({
          installation,
          namespace_id: randomUUID(),
          thumbprint,
          destination,
          contacted: handshake,
        });
        await trx('spike_usage').insert({ installation });
        await replace(trx, installation, events, scopes);
        return installation;
      });
    },
    async approve(id: string, revision: number) {
      const { digest } = await appInstallations.service.preview(manifestUrl);
      return appInstallations.service.approve(owner, id, { manifestUrl, digest, revision });
    },
    uninstall: (id: string) => appInstallations.service.uninstall(owner, id),
    // Simulate backend discovery with the test suite's staff-backed credential.
    async token(installation: string) {
      const scopes = await grant(db, installation, thumbprint);
      if (!scopes) {
        throw new Error('Untrusted app');
      }
      const issued = await issueTestAppToken(db, {
        installationId: installation,
        userId,
        clientScopes: [...scopes],
      });
      const active = await db('spike_targets')
        .where({ installation, thumbprint, active: true })
        .update({ contacted: true });
      if (!active) {
        throw new Error('Installation no longer active');
      }
      return issued;
    },
    async api(purpose: Purpose, { installation, revision, events }: Message) {
      if (!(await grant(db, installation, thumbprint))) {
        return new Response(null, { status: 403 });
      }
      return db.transaction(async (trx) => {
        await trx('app_installations').where({ id: installation }).forShare().first();
        if (purpose === 'replace') {
          await trx('spike_boundary').where({ id: 1 }).forUpdate().first();
        }
        const scopes = await grant(trx, installation, thumbprint);
        const target = await trx('spike_targets')
          .where({ installation, thumbprint })
          .forUpdate()
          .first();
        if (!target || !scopes) {
          return new Response(null, { status: 403 });
        }
        await trx('spike_targets').where({ installation }).update({ contacted: true });
        if (purpose === 'replace') {
          if (revision !== target.revision) {
            return new Response(null, { status: 409 });
          }
          try {
            await replace(trx, installation, events, scopes);
          } catch (error) {
            if (error instanceof InvalidSelection) {
              return new Response(error.message, { status: 400 });
            }
            throw error;
          }
        }
        return Response.json({
          ...(await trx('spike_targets')
            .where({ installation })
            .first('revision', 'gaps', 'reason', 'first_gap', 'last_gap')),
          events: await trx('spike_subs')
            .where({ installation })
            .select('id', 'topic as event')
            .orderBy('topic'),
        });
      });
    },
  };
}

interface Delivery {
  id: number;
  topic: string;
  installation: string;
  subscription: string | null;
  occurred: Date;
  object_id: string;
  updated: Date | null;
  deletion_reason: 'deleted' | 'converted' | null;
  snapshot_owner: string | null;
  snapshot: Record<string, unknown> | null;
  incomplete: number;
  attempts: number;
  claim: string;
}

const day = 86400000;
const delays = [5000, 30000, 120000, 600000, 1800000, 7200000, 21600000, 43200000];

export function dispatcher(db: Knex, wire: Wire, now = Date.now, random = Math.random) {
  // Lock only while allocating work. The per-installation mutex enforces both limits
  // across dispatchers. Backoff never holds up a later delete for the same object.
  async function claim(installation: string): Promise<Delivery | null> {
    return db.transaction(async (trx) => {
      await trx('spike_targets').where({ installation }).forUpdate().first();
      const queue = () => trx('spike_outbox').where({ installation });
      if ((await queue().where('lease', '>', now()).limit(2)).length >= 2) {
        return null;
      }
      const row = await queue()
        .where('due', '<=', now())
        .where('lease', '<=', now())
        .whereNotExists(
          trx('spike_outbox as live')
            .select('live.id')
            .where('live.lease', '>', now())
            .whereRaw(
              'live.installation=spike_outbox.installation AND live.object_id=spike_outbox.object_id',
            ),
        )
        .orderBy('id')
        .forUpdate()
        .first();
      if (!row) {
        return null;
      }
      const token = randomUUID();
      await queue()
        .where({ id: row.id })
        .update({ claim: token, lease: now() + 30000, attempts: row.attempts + 1 });
      return { ...row, claim: token };
    });
  }

  async function settle(row: Delivery, reason: string | null, delay = 0) {
    const { installation, id, claim: token } = row;
    await db.transaction(async (trx) => {
      await trx('spike_targets').where({ installation }).forUpdate().first();
      const work = trx('spike_outbox').where({ id, claim: token });
      if (delay) {
        await work.update({
          due: Math.min(now() + delay, new Date(row.occurred).getTime() + day),
          lease: 0,
          claim: null,
        });
      } else if ((await work.delete()) && reason) {
        await trx('spike_targets')
          .where({ installation })
          .update({
            reason,
            gaps: trx.raw('gaps+1'),
            first_gap: trx.raw('COALESCE(first_gap, UTC_TIMESTAMP(3))'),
            last_gap: trx.raw('UTC_TIMESTAMP(3)'),
          });
      }
    });
  }

  async function deliver(row: Delivery) {
    const { installation, topic } = row;
    const expiresAt = new Date(row.occurred).getTime() + day;
    if (now() >= expiresAt) {
      return settle(row, 'expired');
    }
    if (row.attempts > delays.length) {
      return settle(row, 'exhausted');
    }
    const cleanup = topic === 'uninstall';
    const message: Message = {
      installation,
      id: String(row.id),
      occurred_at: new Date(row.occurred).toISOString(),
    };
    if (!cleanup) {
      message.event = topic;
      message.object = {
        type: topic.split('.')[0],
        id: row.object_id,
        updated_at: row.updated ? new Date(row.updated).toISOString() : null,
      };
      if (row.deletion_reason) {
        message.deletion = { reason: row.deletion_reason };
        if (row.deletion_reason === 'deleted' && row.snapshot_owner && row.snapshot) {
          message.deletion.metafields = row.snapshot;
        }
        if (row.incomplete) {
          message.deletion.incomplete = true;
        }
      }
    }
    const target = await db('spike_targets').where({ installation }).first();
    const send = await wire.prepare(target.destination, cleanup ? 'uninstall' : 'event', message);
    if (!cleanup) {
      const scopes = await grant(db, installation, target.thumbprint);
      const sub = await db('spike_subs')
        .where({ installation, topic, id: row.subscription })
        .first();
      if (
        !sub ||
        !scopes?.includes(sub.permission) ||
        (row.snapshot_owner !== null && target.namespace_id !== row.snapshot_owner)
      ) {
        return settle(row, 'revoked');
      }
    }
    // Cancellation removes the row. This final read commits us to sending:
    // after that point the request is in flight and cannot be recalled.
    const live = await db('spike_outbox').where({ id: row.id, claim: row.claim }).first('lease');
    const sendingAt = now();
    if (!live || Number(live.lease) <= sendingAt) {
      return;
    }
    if (sendingAt >= expiresAt) {
      return settle(row, 'expired');
    }
    const response = await send().catch(() => null);
    if (response?.ok) {
      return settle(row, null);
    }
    if (
      response &&
      response.status < 500 &&
      (!cleanup || response.status === 410) &&
      ![408, 429].includes(response.status)
    ) {
      return settle(row, 'http-' + response.status);
    }
    const base = delays[row.attempts];
    if (!base) {
      return settle(row, 'exhausted');
    }
    const retryAfter = Math.min(3600000, Number(response?.headers.get('Retry-After')) * 1000 || 0);
    return settle(row, null, Math.max(retryAfter, Math.round(base * (0.8 + random() * 0.4))));
  }

  async function drain(installation: string) {
    for (;;) {
      const row = await claim(installation);
      if (!row) {
        return;
      }
      await deliver(row);
    }
  }
  return {
    claim,
    deliver,
    async sweep() {
      const targets = await db('spike_outbox').distinct('installation').where('due', '<=', now());
      await Promise.all(
        targets.flatMap(({ installation }) => [drain(installation), drain(installation)]),
      );
    },
  };
}
