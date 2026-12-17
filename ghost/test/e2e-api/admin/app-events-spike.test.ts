import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { transactionsWaitingOn } from '../../utils/lock-waits';
import type { Knex } from 'knex';
import nock from 'nock';
import { CHALLENGE_PATH, thumbprintOf } from '@tryghost/app-contracts/identity';
import { agentProvider, fixtureManager, mockManager } from '../../utils/e2e-framework';
import {
  answerTestChallenge,
  generateTestAppKeys,
  generateTestKey,
  signTestManifest,
  type TestAppKeys,
  type TestKey,
} from '../../utils/app-identity';
import { setup, teardown } from '../../utils/app-events-spike/capture';
import { platform, dispatcher } from '../../utils/app-events-spike/platform';
import {
  destination,
  listen,
  origin,
  site,
  sign,
  type Message,
  type Wire,
} from '../../utils/app-events-spike/wire';

const models = require('../../../core/server/models');
const config = require('../../../core/shared/config');
const jobsService: typeof import('../../../core/server/services/jobs-service') = require('../../../core/server/services/jobs-service');
const selected = (...names: string[]) => names.map((event) => ({ event }));
class Sweep {
  static type = 'spike-app-events';
  static replayAfterRestart = true;
}

// Opt in explicitly. The prototype needs MySQL stored routines and trigger privileges.
describe.skipIf(
  process.env.GHOST_APP_EVENTS_SPIKE !== '1' || config.get('auth:engine') !== 'better-auth',
)('App events spike', () => {
  let agent: Awaited<ReturnType<typeof agentProvider.getAdminAPIAgent>>;
  let db: Knex;
  let keys: TestAppKeys;
  let siteKey: TestKey;
  let ghost: ReturnType<typeof platform>;
  let wire: Wire;
  let worker: ReturnType<typeof dispatcher>;
  let initial: Message['events'];
  let refuse: boolean;
  let outcome: number;
  let clock: number;
  let userId: string;
  let onEvent: (message: Message) => Promise<void>;
  const received: Array<{ purpose: string; message: Message; attempt: string }> = [];
  const queue = () => db('spike_outbox').orderBy('id');
  const migratedUri = 'at://did:plc:example/site.standard.document/imported-key';
  type Field = { key: string; value: unknown; secret?: boolean; cleanup?: boolean };
  async function writeFields(
    installation: string,
    postId: string,
    fields: Field[],
    executor: Knex = db,
  ) {
    await executor.transaction(async (trx) => {
      await models.Post.lockForUpdate([postId], { transacting: trx, columns: ['id'] });
      const owner = await trx('spike_targets').where({ installation }).forShare().first();
      await trx('spike_post_fields')
        .insert(
          fields.map((field) => ({
            namespace_id: owner.namespace_id,
            post_id: postId,
            field_key: field.key,
            field_value: JSON.stringify(field.value),
            secret: field.secret ?? false,
            cleanup: field.cleanup ?? false,
          })),
        )
        .onConflict(['post_id', 'namespace_id', 'field_key'])
        .merge();
    });
  }
  const draft = async () => {
    const result = await agent
      .post('posts/')
      .body({ posts: [{ title: 'Event ' + randomUUID(), status: 'draft' }] })
      .expectStatus(201);
    return result.body.posts[0];
  };
  const publish = async () => {
    const post = await draft();
    const result = await agent
      .put('posts/' + post.id + '/')
      .body({ posts: [{ status: 'published', updated_at: post.updated_at }] })
      .expectStatus(200);
    return result.body.posts[0];
  };
  let done: () => void;
  let failed: (error: unknown) => void;
  async function wake() {
    const finished = new Promise<void>((resolve, reject) => {
      done = resolve;
      failed = reject;
    });
    await jobsService.getInstance().dispatch(new Sweep());
    await finished;
  }

  beforeAll(async () => {
    agent = await agentProvider.getAdminAPIAgent();
    await fixtureManager.init('users', 'posts', 'integrations', 'api_keys');
    await agent.loginAsOwner();
    db = models.Base.knex;
    userId = fixtureManager.get('users', 0).id;
    keys = await generateTestAppKeys();
    siteKey = await generateTestKey();
    ghost = platform(db, await thumbprintOf(keys.backend.publicJwk), userId);
    await setup(db);
    jobsService.getInstance().handle(Sweep, async () => {
      try {
        await worker.sweep();
        done();
      } catch (error) {
        failed(error);
      }
    });
    wire = await listen(
      keys.backend,
      siteKey,
      async (purpose, message, attempt) => {
        received.push({ purpose, message, attempt });
        if (purpose === 'install') {
          const response = await wire.request('read', { installation: message.installation });
          assert.equal(response.status, 403, 'Uncommitted installations cannot access the API');
          return refuse ? new Response(null, { status: 403 }) : Response.json({ events: initial });
        }
        if (purpose === 'event') {
          await onEvent(message);
        }
        return new Response(null, { status: outcome });
      },
      ghost.api,
    );
  });

  async function serve(appId = 'com.example.podcast', scopes = ['post:read', 'post:browse']) {
    const signed = await signTestManifest(
      {
        id: appId,
        name: 'Podcast',
        description: 'Announce each publication.',
        author: { name: 'Example Audio', url: 'https://example.com' },
        accent_color: '#ff5500',
        icon: { name: 'audio-lines' },
        surfaces: [{ type: 'admin_page', url: '/admin' }],
        scopes,
        identity_key: keys.identity.publicJwk,
        backend_key: keys.backend.publicJwk,
        development: false,
        manifest_url: origin + '/ghost-app.json',
      },
      keys.identity,
    );
    nock(origin).persist().get('/ghost-app.json').reply(200, signed);
    nock(origin)
      .persist()
      .post(CHALLENGE_PATH)
      .reply(async (_uri, body) => [
        200,
        await answerTestChallenge(
          typeof body === 'string' ? body : JSON.stringify(body),
          keys.backend,
          origin + CHALLENGE_PATH,
        ),
      ]);
  }

  beforeEach(async () => {
    mockManager.disableNetwork();
    await serve();
    initial = selected('post.published');
    received.length = 0;
    outcome = 204;
    refuse = false;
    clock = Date.now();
    worker = dispatcher(
      db,
      wire,
      () => clock,
      () => 0.5,
    );
    onEvent = async () => {};
  });

  afterEach(async () => {
    nock.cleanAll();
    mockManager.restore();
    for (const { id } of await db('app_installations').whereIn('current_app_id', [
      'com.example.podcast',
      'com.example.monitor',
    ])) {
      await ghost.uninstall(id);
    }
    for (const table of [
      'spike_post_fields',
      'spike_outbox',
      'spike_usage',
      'spike_subs',
      'spike_targets',
    ]) {
      await db(table).delete();
    }
  });
  afterAll(async () => {
    await wire?.close();
    if (db) {
      await teardown(db);
    }
  });

  it('aborts on refusal or unapproved selection and commits nothing', async () => {
    refuse = true;
    await assert.rejects(ghost.install(wire), /Install refused/);
    refuse = false;
    initial = selected('post.edited', 'tag.added');
    await assert.rejects(ghost.install(wire), /unapproved/);
    assert.equal(
      (await db('app_installations').where({ app_id: 'com.example.podcast' })).length,
      0,
    );
    assert.deepEqual(await db('spike_subs'), []);
    assert.deepEqual(await queue(), []);
  });

  it('publishes through Core, retries a lost acknowledgement and removes a paid post after bulk access changes', async () => {
    initial = selected('post.published', 'post.edited', 'post.unpublished', 'post.deleted');
    const installation = await ghost.install(wire);
    const { token } = await ghost.token(installation);
    await agent
      .get('tags/')
      .header('Authorization', 'Bearer ' + token)
      .expectStatus(403);
    const mirror = new Map<string, string>();
    const announcements = new Set<string>();
    onEvent = async (message) => {
      const id = message.object!.id;
      if (message.deletion?.reason === 'deleted') {
        mirror.delete(id);
        return;
      }
      const { body } = await agent
        .get('posts/' + id + '/')
        .header('Authorization', 'Bearer ' + token)
        .expectStatus(200);
      const post = body.posts[0];
      if (post.status === 'published' && post.visibility === 'public') {
        mirror.set(id, post.title);
      } else {
        mirror.delete(id);
      }
      if (message.event === 'post.published') {
        announcements.add(message.id!);
      }
    };
    const post = await publish();
    assert.deepEqual(
      (await queue()).map((row) => row.topic),
      ['post.edited', 'post.published'],
    );
    assert.equal(received.length, 1);
    outcome = 503;
    await wake();
    assert.equal(mirror.get(post.id), post.title);
    outcome = 204;
    clock += 10000;
    await wake();
    assert.deepEqual(
      received.map((r) => r.message.event),
      [undefined, 'post.edited', 'post.published', 'post.edited', 'post.published'],
    );
    assert.deepEqual(received[1].message, received[3].message);
    assert.notEqual(received[1].attempt, received[3].attempt);
    assert.equal(announcements.size, 1);
    assert(!JSON.stringify(received).includes(post.title));
    await agent
      .put('posts/bulk/?filter=' + encodeURIComponent('id:' + post.id))
      .body({ bulk: { action: 'access', meta: { visibility: 'paid' } } })
      .expectStatus(200);
    await wake();
    assert.equal(mirror.size, 0);
    assert.deepEqual(await queue(), []);
  });

  it('wakes the real jobs service from a post-commit notification without an Admin poll', async () => {
    const events = require('../../../core/server/lib/common/events');
    await ghost.install(wire);
    const dispatched = new Promise<void>((resolve, reject) => {
      events.once('post.published', () => {
        wake().then(resolve, reject);
      });
    });
    const post = await publish();
    await dispatched;
    assert.equal(received[1].message.object?.id, post.id);
    assert.deepEqual(await queue(), []);
  });

  it('lets a second installation progress while the first is stalled', async () => {
    const slow = await ghost.install(wire);
    nock.cleanAll();
    await serve('com.example.monitor');
    const fast = await ghost.install(wire);
    await publish();
    const order: string[] = [];
    let release: () => void;
    const stall = new Promise<void>((resolve) => {
      release = resolve;
    });
    onEvent = async ({ installation }) => {
      if (installation === slow) {
        await stall;
      }
      order.push(installation);
      if (installation === fast) {
        release();
      }
    };
    await worker.sweep();
    assert.deepEqual(order, [fast, slow]);
    assert.deepEqual(await queue(), []);
  });

  it('handles concurrent commits, caps live claims and recovers after retry exhaustion', async () => {
    const installation = await ghost.install(wire);
    const posts = [await draft(), await draft(), await draft()];
    await Promise.all(
      posts.map(({ id }) => db('posts').where({ id }).update({ status: 'published' })),
    );
    assert.equal((await queue()).length, 3);
    const claims = await Promise.all(posts.map(() => worker.claim(installation)));
    assert.equal(claims.filter(Boolean).length, 2);
    clock += 31000;
    outcome = 429;
    for (let i = 0; i < 30; i++) {
      await worker.sweep();
      const pending = await queue();
      if (!pending.length) {
        break;
      }
      clock = Math.min(...pending.map((row) => Number(row.due)));
    }
    const current = await (await wire.request('read', { installation })).json();
    assert.equal(current.reason, 'exhausted');
    assert.equal(current.gaps, 3);
    assert.equal(
      received.filter((r) => r.purpose === 'event').length,
      3 * 9 - 2,
      'Two claims were lost before reaching the app',
    );
    assert.deepEqual(await queue(), []);
  });

  it('keeps the result of a newer attempt when the previous lease owner returns late', async () => {
    const installation = await ghost.install(wire);
    await publish();
    const first = await worker.claim(installation);
    assert(first);
    let acknowledge: () => void;
    const blocked = new Promise<void>((resolve) => {
      acknowledge = resolve;
    });
    let entered: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const effects = new Set<string>();
    onEvent = async (message) => {
      if (!effects.has(message.id!)) {
        effects.add(message.id!);
        entered();
        await blocked;
      }
    };
    const late = worker.deliver(first);
    await started;
    clock += 31000;
    try {
      outcome = 503;
      await worker.sweep();
    } finally {
      outcome = 204;
      acknowledge!();
      await late;
    }
    assert.equal((await queue()).length, 1, 'Late 204 cannot clear a newer claim');
    clock += 31000;
    await worker.sweep();
    assert.equal(effects.size, 1);
    assert.equal(received.length, 4);
    assert.deepEqual(await queue(), []);
  });

  it('repairs a missed delete by comparing a fresh scoped archive against the remote inventory', async () => {
    const post = await publish();
    initial = selected('post.deleted');
    const installation = await ghost.install(wire);
    const { token } = await ghost.token(installation);
    await writeFields(installation, post.id, [
      { key: 'document_uri', value: migratedUri, cleanup: true },
    ]);
    const remote = new Set<string>();
    async function backfill() {
      const current = new Set<string>();
      let page: number | null = 1;
      while (page) {
        const result: {
          body: {
            posts: Array<{ id: string; status: string; visibility: string }>;
            meta: { pagination: { next: number | null } };
          };
        } = await agent
          .get('posts/?limit=10&page=' + page)
          .header('Authorization', 'Bearer ' + token)
          .expectStatus(200);
        for (const item of result.body.posts) {
          if (item.status === 'published' && item.visibility === 'public') {
            current.add(item.id);
          }
        }
        page = result.body.meta.pagination.next;
      }
      for (const id of current) {
        remote.add(id);
      }
      for (const id of remote) {
        if (!current.has(id)) {
          remote.delete(id);
        }
      }
    }
    await backfill();
    assert(remote.has(post.id));
    await agent.delete('posts/' + post.id + '/').expectStatus(204);
    clock += 86410000;
    await worker.sweep();
    assert.deepEqual(await queue(), []);
    assert.equal(received.length, 1);
    assert(remote.has(post.id));
    assert.equal((await (await wire.request('read', { installation })).json()).reason, 'expired');
    await backfill();
    assert(!remote.has(post.id));
  });

  it('uses an authenticated, versioned selection and never resurrects cancelled retries', async () => {
    const installation = await ghost.install(wire, false);
    assert.deepEqual(received, []);
    const put = (revision: number, ...names: string[]) =>
      wire.request('replace', { installation, revision, events: selected(...names) });
    assert.equal((await put(0, 'post.published', 'tag.edited')).status, 400);
    assert.equal((await put(0, 'post.published.edited')).status, 400);
    const first = await (await put(0, 'post.published')).json();
    assert.equal(first.revision, 1);
    assert.equal((await put(0)).status, 409);
    await publish();
    outcome = 503;
    await worker.sweep();
    const next = await (await put(1, 'post.published', 'post.deleted')).json();
    assert.equal(next.events[1].id, first.events[0].id);
    assert.equal((await queue()).length, 1);
    assert.equal((await put(2)).status, 200);
    assert.deepEqual(await queue(), []);
    const last = await (await put(3, 'post.published')).json();
    assert.notEqual(last.events[0].id, first.events[0].id);
    assert.equal((await (await put(4, 'post.published')).json()).revision, 4);
    clock += 60000;
    await worker.sweep();
    assert.equal(received.length, 1);
  });

  it('rejects tampering, an incorrect audience, a purpose swap and a replay', async () => {
    const installation = await ghost.install(wire);
    const signed = await sign(siteKey, site, destination, 'event', { installation, id: 'one' });
    assert.equal(
      (await wire.send(destination, 'event', { ...signed, body: signed.body + ' ' })).status,
      401,
    );
    assert.equal((await wire.send(destination, 'uninstall', signed)).status, 401);
    const other = await sign(siteKey, site, origin + '/elsewhere', 'event', { installation });
    assert.equal((await wire.send(destination, 'event', other)).status, 401);
    assert.equal((await wire.send(destination, 'event', signed)).status, 204);
    assert.equal((await wire.send(destination, 'event', signed)).status, 401);
  });

  it('rolls capture back with a post and recovers a committed occurrence after a lost wake and lease expiry', async () => {
    const installation = await ghost.install(wire);
    const post = await draft();
    await assert.rejects(
      db.transaction(async (trx) => {
        await trx('posts').where({ id: post.id }).update({ status: 'published' });
        assert.equal((await trx('spike_outbox')).length, 1);
        throw new Error('Abort');
      }),
      /Abort/,
    );
    assert.deepEqual(await queue(), []);
    await db('posts').where({ id: post.id }).update({ status: 'published' });
    const replacement = dispatcher(db, wire, () => clock);
    const claims = await Promise.all([worker.claim(installation), replacement.claim(installation)]);
    assert.equal(claims.filter(Boolean).length, 1);
    clock += 31000;
    await worker.deliver(claims.find(Boolean)!);
    assert.equal(received.length, 1, 'An expired lease cannot start a send even before reclaim');
    const live = await replacement.claim(installation);
    assert(live);
    await worker.deliver(claims.find(Boolean)!);
    assert.equal(received.length, 1);
    await replacement.deliver(live);
    assert.equal(received[1].message.event, 'post.published');
    assert.deepEqual(await queue(), []);
  });

  async function waitsForLock(table: string) {
    const deadline = Date.now() + 3000;
    while (Date.now() < deadline) {
      if ((await transactionsWaitingOn(db, table)) > 0) {
        return true;
      }
      await new Promise((resolve) => {
        setTimeout(resolve, 10);
      });
    }
    return false;
  }

  it('lets a publish finish inside a paused install handshake without selecting the new app', async () => {
    const first = await ghost.install(wire);
    nock.cleanAll();
    await serve('com.example.monitor');
    const second = await ghost.install({
      ...wire,
      notify: async (...args) => {
        await publish();
        return wire.notify(...args);
      },
    });
    assert.deepEqual(
      (await queue()).map((row) => row.installation),
      [first],
    );
    const next = await publish();
    assert.deepEqual(
      new Set((await queue().where({ object_id: next.id })).map((row) => row.installation)),
      new Set([first, second]),
    );
  });

  for (const action of ['approve', 'uninstall']) {
    it('orders ' + action + ' behind a publish and cancels work when access ends', async () => {
      const installation = await ghost.install(wire);
      nock.cleanAll();
      await serve('com.example.podcast', ['post:browse']);
      const { id } = await draft();
      const publishing = await db.transaction();
      let change: Promise<unknown>;
      let waited = false;
      try {
        await publishing('posts').where({ id }).update({ status: 'published' });
        change =
          action === 'approve' ? ghost.approve(installation, 0) : ghost.uninstall(installation);
        waited = await waitsForLock('spike_boundary');
      } finally {
        await publishing.commit();
      }
      await change;
      assert(waited);
      await publish();
      assert.deepEqual(
        (await queue()).map((row) => row.topic),
        action === 'approve' ? [] : ['uninstall'],
      );
    });
  }

  it('captures a new selection even when the content transaction read an older snapshot', async () => {
    const installation = await ghost.install(wire, false);
    const { id } = await draft();
    await db.transaction(async (trx) => {
      assert.deepEqual(await trx('spike_subs'), []);
      const accepted = await wire.request('replace', {
        installation,
        revision: 0,
        events: selected('post.published'),
      });
      assert.equal(accepted.status, 200);
      await trx('posts').where({ id }).update({ status: 'published' });
    });
    assert.deepEqual(
      (await queue()).map((row) => row.object_id),
      [id],
    );
  });

  it('orders a subscription change after an in-progress publish before the app scans', async () => {
    const installation = await ghost.install(wire, false);
    const { id } = await draft();
    const publishing = await db.transaction();
    let pending: Promise<Response>;
    let waited = false;
    try {
      await publishing('posts').where({ id }).update({ status: 'published' });
      pending = wire.request('replace', {
        installation,
        revision: 0,
        events: selected('post.published'),
      });
      waited = await waitsForLock('spike_boundary');
    } finally {
      await publishing.commit();
    }
    assert.equal((await pending).status, 200);
    assert(waited);
    assert.equal((await db('posts').where({ id }).first()).status, 'published');
    assert.deepEqual(await queue(), []);
    await publish();
    assert.equal((await queue()).length, 1);
  });

  it('retries the original private mapping after cascade and removes a migrated document once', async () => {
    initial = selected('post.deleted');
    const installation = await ghost.install(wire);
    const { id, title } = await draft();
    const remote = new Set([migratedUri]);
    await writeFields(installation, id, [
      { key: 'document_uri', value: migratedUri, cleanup: true },
      { key: 'preferences', value: { locales: ['en', 'sv'], sync: true } },
      { key: 'credential', value: 'never-copy', secret: true, cleanup: true },
    ]);
    await agent.delete('posts/' + id + '/').expectStatus(204);
    assert.deepEqual(await db('spike_post_fields').where({ post_id: id }), []);
    const [row] = await queue();
    assert(!JSON.stringify(row).includes('never-copy'));
    assert(!JSON.stringify(row).includes(title));
    let removes = 0;
    onEvent = async (message) => {
      const uri = message.deletion?.metafields?.document_uri;
      if (typeof uri === 'string' && remote.delete(uri)) {
        removes += 1;
      }
    };
    outcome = 503;
    await wake();
    assert.equal(remote.size, 0);
    assert.deepEqual(received[1].message.deletion, {
      reason: 'deleted',
      metafields: {
        document_uri: migratedUri,
        preferences: { locales: ['en', 'sv'], sync: true },
      },
    });
    outcome = 204;
    clock += 10000;
    await wake();
    assert.deepEqual(received[1].message, received[2].message);
    assert.notEqual(received[1].attempt, received[2].attempt);
    assert.equal(removes, 1);
    assert.deepEqual(await queue(), []);
  });

  it('separates bulk delete snapshots by post and app even on a shared backend', async () => {
    initial = selected('post.deleted');
    const first = await ghost.install(wire);
    nock.cleanAll();
    await serve('com.example.monitor');
    const second = await ghost.install(wire);
    const a = await draft();
    const b = await draft();
    await writeFields(first, a.id, [{ key: 'mapping', value: 'a1' }]);
    await writeFields(second, a.id, [{ key: 'mapping', value: 'a2' }]);
    await writeFields(first, b.id, [{ key: 'mapping', value: 'b1' }]);
    await writeFields(second, b.id, [{ key: 'mapping', value: 'secret-b2', secret: true }]);
    const filter = encodeURIComponent("id:['" + a.id + "','" + b.id + "']");
    await agent.delete('posts/?filter=' + filter).expectStatus(200);
    assert.deepEqual(await db('spike_post_fields'), []);
    const rows = await queue();
    assert.equal(rows.length, 4);
    assert(!JSON.stringify(rows).includes('secret-b2'));
    await wake();
    const messages = received
      .filter((item) => item.purpose === 'event')
      .map((item) => item.message);
    assert.equal(messages.length, 4);
    function deletion(installation: string, id: string) {
      return messages.find((m) => m.installation === installation && m.object?.id === id)?.deletion;
    }
    assert.deepEqual(deletion(first, a.id), { reason: 'deleted', metafields: { mapping: 'a1' } });
    assert.deepEqual(deletion(second, a.id), { reason: 'deleted', metafields: { mapping: 'a2' } });
    assert.deepEqual(deletion(first, b.id), { reason: 'deleted', metafields: { mapping: 'b1' } });
    assert.deepEqual(deletion(second, b.id), { reason: 'deleted' });
  });

  it('rolls back both the cascade and its queued snapshot', async () => {
    initial = selected('post.deleted');
    const installation = await ghost.install(wire);
    const { id } = await draft();
    await writeFields(installation, id, [{ key: 'document_uri', value: migratedUri }]);
    await assert.rejects(
      db.transaction(async (trx) => {
        await models.Post.destroy({ id, transacting: trx, context: { user: userId } });
        assert.deepEqual(await trx('spike_post_fields'), []);
        assert.equal((await trx('spike_outbox').first()).snapshot.document_uri, migratedUri);
        throw new Error('Abort delete');
      }),
      /Abort delete/,
    );
    assert.deepEqual(await queue(), []);
    assert.equal((await db('spike_post_fields').first()).field_value, migratedUri);
  });

  it('takes a current read of the final mapping after a concurrent writer commits', async () => {
    initial = selected('post.deleted');
    const installation = await ghost.install(wire);
    const { id } = await draft();
    await writeFields(installation, id, [{ key: 'document_uri', value: 'previous' }]);
    const writing = await db.transaction();
    let deleting: Promise<unknown>;
    let waited = false;
    try {
      await writeFields(installation, id, [{ key: 'document_uri', value: migratedUri }], writing);
      deleting = db.transaction(async (trx) => {
        await trx('spike_post_fields').where({ post_id: id }).first();
        await models.Post.destroy({ id, transacting: trx, context: { user: userId } });
      });
      waited = await waitsForLock('posts');
    } finally {
      await writing.commit();
    }
    await deleting;
    assert(waited);
    await worker.sweep();
    assert.equal(received[1].message.deletion?.metafields?.document_uri, migratedUri);
  });

  it('keeps cleanup keys on overflow and reports a gap when the installation runs out of bytes', async () => {
    initial = selected('post.deleted');
    const installation = await ghost.install(wire);
    const remove = async () => {
      const { id } = await draft();
      await writeFields(installation, id, [
        { key: 'document_uri', value: migratedUri, cleanup: true },
        { key: 'large_cleanup', value: '🌊'.repeat(5000), cleanup: true },
      ]);
      await agent.delete('posts/' + id + '/').expectStatus(204);
    };
    await remove();
    const [first] = await queue();
    assert.deepEqual(first.snapshot, { document_uri: migratedUri });
    assert(first.snapshot_bytes > 0 && first.snapshot_bytes < 16384);
    await db('spike_targets')
      .where({ installation })
      .update({ snapshot_budget: first.snapshot_bytes });
    await remove();
    const [, second] = await queue();
    assert.equal(second.snapshot, null);
    assert.equal(second.snapshot_bytes, 0);
    await worker.sweep();
    const byId = (id: number) =>
      received.find((r) => r.message.id === String(id))?.message.deletion;
    assert.deepEqual(byId(first.id), {
      reason: 'deleted',
      metafields: { document_uri: migratedUri },
      incomplete: true,
    });
    assert.deepEqual(byId(second.id), { reason: 'deleted', incomplete: true });
    const gap = await (await wire.request('read', { installation })).json();
    assert.equal(gap.reason, 'snapshot-overflow');
    assert.equal(gap.gaps, 2);
    assert.deepEqual(await queue(), []);
  });

  it('reserves the last eighth of the installation budget for cleanup keys', async () => {
    initial = selected('post.deleted');
    const installation = await ghost.install(wire);
    await db('spike_targets').where({ installation }).update({ snapshot_budget: 1024 });
    const post = await draft();
    await writeFields(installation, post.id, [
      { key: 'document_uri', value: migratedUri, cleanup: true },
      { key: 'description', value: 'x'.repeat(840) },
    ]);
    await agent.delete('posts/' + post.id + '/').expectStatus(204);
    const [row] = await queue();
    assert.deepEqual(row.snapshot, { document_uri: migratedUri });
    assert.equal(row.incomplete, 1);
    await worker.sweep();
    assert.equal(received[1].message.deletion?.incomplete, true);
  });

  it('cancels the queued snapshot across a break in namespace ownership', async () => {
    initial = selected('post.deleted');
    const installation = await ghost.install(wire);
    const { id } = await draft();
    await writeFields(installation, id, [{ key: 'document_uri', value: migratedUri }]);
    await agent.delete('posts/' + id + '/').expectStatus(204);
    outcome = 503;
    await worker.sweep();
    const target = () => db('spike_targets').where({ installation });
    const { namespace_id } = await target().first();
    await target().update({ namespace_id: null });
    await target().update({ namespace_id });
    assert.deepEqual(await queue(), []);
    clock += 10000;
    await worker.sweep();
    assert.equal(received.length, 2);
    assert.equal((await target().first()).reason, 'revoked');
  });

  it('delivers the deletion mapping while an older edit is backing off', async () => {
    initial = selected('post.edited', 'post.deleted');
    const installation = await ghost.install(wire);
    const { id } = await publish();
    await writeFields(installation, id, [{ key: 'document_uri', value: migratedUri }]);
    await agent.delete('posts/' + id + '/').expectStatus(204);
    onEvent = async (message) => {
      outcome = message.event === 'post.edited' ? 503 : 204;
    };
    await worker.sweep();
    assert.equal(received[2].message.deletion?.metafields?.document_uri, migratedUri);
    assert.deepEqual(
      (await queue()).map((row) => row.topic),
      ['post.edited'],
    );
    const usage = await db('spike_usage').where({ installation }).first();
    assert.equal(usage.pending, 1);
    assert.equal(usage.bytes, 0);
  });

  it('expires a deletion that crosses the age limit while signing with a live lease', async () => {
    initial = selected('post.deleted');
    const installation = await ghost.install(wire);
    const { id } = await draft();
    await writeFields(installation, id, [{ key: 'document_uri', value: migratedUri }]);
    await agent.delete('posts/' + id + '/').expectStatus(204);
    const [row] = await queue();
    clock = new Date(row.occurred).getTime() + 86400000 - 1;
    let prepared = false;
    const signing = dispatcher(
      db,
      {
        ...wire,
        prepare: async (...args) => {
          const send = await wire.prepare(...args);
          prepared = true;
          clock += 1;
          return send;
        },
      },
      () => clock,
    );
    await signing.sweep();
    assert(prepared);
    assert.deepEqual(
      received.map((r) => r.purpose),
      ['install'],
    );
    assert.deepEqual(await queue(), []);
    assert.equal((await (await wire.request('read', { installation })).json()).reason, 'expired');
  });

  it('drops a signed deletion cancelled before final send authorization', async () => {
    initial = selected('post.deleted');
    const installation = await ghost.install(wire);
    const { id } = await draft();
    await writeFields(installation, id, [{ key: 'document_uri', value: migratedUri }]);
    await agent.delete('posts/' + id + '/').expectStatus(204);
    const cancelling = dispatcher(
      db,
      {
        ...wire,
        prepare: async (...args) => {
          const send = await wire.prepare(...args);
          await db('spike_targets').where({ installation }).update({ namespace_id: null });
          return send;
        },
      },
      () => clock,
    );
    await cancelling.sweep();
    assert.deepEqual(
      received.map((r) => r.purpose),
      ['install'],
    );
    assert.deepEqual(await queue(), []);
  });

  it('preserves both publications, bulk unpublish and the old identity on bulk deletion', async () => {
    initial = selected('post.published', 'post.unpublished', 'post.deleted');
    await ghost.install(wire);
    const post = await publish();
    const filter = encodeURIComponent('id:' + post.id);
    await agent
      .put('posts/bulk/?filter=' + filter)
      .body({ bulk: { action: 'unpublish' } })
      .expectStatus(200);
    const { body } = await agent.get('posts/' + post.id + '/').expectStatus(200);
    await agent
      .put('posts/' + post.id + '/')
      .body({ posts: [{ status: 'published', updated_at: body.posts[0].updated_at }] })
      .expectStatus(200);
    await agent.delete('posts/?filter=' + filter).expectStatus(200);
    await wake();
    const messages = received.slice(1).map((item) => item.message);
    assert.deepEqual(
      messages.map((m) => m.event),
      ['post.published', 'post.unpublished', 'post.published', 'post.unpublished', 'post.deleted'],
    );
    assert.equal(new Set(messages.map((m) => m.id)).size, 5);
    assert(messages.every((m) => m.object?.id === post.id && m.object?.type === 'post'));
  });

  it('does not deliver historical content after removing and restoring a permission', async () => {
    const installation = await ghost.install(wire);
    await publish();
    nock.cleanAll();
    await serve('com.example.podcast', ['post:browse']);
    await ghost.approve(installation, 0);
    nock.cleanAll();
    await serve();
    await ghost.approve(installation, 1);
    await worker.sweep();
    const current = await (await wire.request('read', { installation })).json();
    assert.equal(current.reason, 'revoked');
    assert.deepEqual(current.events, []);
    assert.equal(received.length, 1);
    assert.deepEqual(await queue(), []);
  });

  for (const [status, exit, enter] of [
    ['published', 'unpublished', 'published'],
    ['scheduled', 'unscheduled', 'scheduled'],
  ] as const) {
    it('captures both sides of a ' + status + ' conversion', async () => {
      const { id } = await draft();
      await db('posts').where({ id }).update({ status });
      initial = selected('post.' + exit, 'post.deleted', 'page.added', 'page.' + enter);
      await ghost.install(wire);
      await db('posts').where({ id }).update({ type: 'page' });
      await worker.sweep();
      assert.deepEqual(
        received.slice(1).map((r) => r.message.event),
        initial.map((item) => item.event),
      );
      assert.deepEqual(received[2].message.deletion, { reason: 'converted' });
    });
  }

  it('captures schedule changes and sends an old-type deletion before the new page identity', async () => {
    initial = selected(
      'post.scheduled',
      'post.rescheduled',
      'post.unscheduled',
      'post.deleted',
      'page.added',
      'page.deleted',
    );
    const installation = await ghost.install(wire);
    const { id } = await draft();
    await writeFields(installation, id, [{ key: 'document_uri', value: migratedUri }]);
    await db('posts')
      .where({ id })
      .update({ status: 'scheduled', published_at: new Date(Date.now() + 86400000) });
    await db('posts')
      .where({ id })
      .update({ published_at: new Date(Date.now() + 172800000) });
    await db('posts').where({ id }).update({ status: 'draft' });
    await db('posts').where({ id }).update({ type: 'page' });
    await worker.sweep();
    assert.equal(
      (await db('spike_post_fields').where({ post_id: id }).first()).field_value,
      migratedUri,
    );
    assert(!JSON.stringify(received).includes(migratedUri));
    assert.deepEqual(received[4].message.deletion, { reason: 'converted' });
    assert.equal(received[5].message.deletion, undefined);
    await agent.delete('pages/' + id + '/').expectStatus(204);
    await worker.sweep();
    assert.deepEqual(received[6].message.deletion, {
      reason: 'deleted',
      metafields: { document_uri: migratedUri },
    });
    assert.deepEqual(
      received.slice(1).map((r) => r.message.event),
      initial.map((item) => item.event),
    );
    assert.equal(received[4].message.object?.type, 'post');
    assert.equal(received[5].message.object?.type, 'page');
  });

  it('resumes the existing selection after suspension without replaying old work', async () => {
    const installation = await ghost.install(wire);
    const [previous] = await db('spike_subs').where({ installation });
    await publish();
    outcome = 503;
    await worker.sweep();
    const status = (value: 'active' | 'suspended') =>
      db('app_installations').where({ id: installation }).update({ status: value });
    await status('suspended');
    await publish();
    assert.equal((await wire.request('read', { installation })).status, 403);
    await status('active');
    clock += 60000;
    await worker.sweep();
    assert.equal(received.length, 2);
    const current = await (await wire.request('read', { installation })).json();
    assert.deepEqual(
      current.events.map((e: { event: string }) => e.event),
      ['post.published'],
    );
    assert.notEqual(current.events[0].id, previous.id);
    assert.equal(current.reason, 'suspended');
    outcome = 204;
    const post = await publish();
    await worker.sweep();
    assert.equal(received[2].message.object?.id, post.id);
  });

  it('resumes only the selected topics still permitted after a narrower approval', async () => {
    nock.cleanAll();
    await serve('com.example.podcast', ['post:read', 'tag:read']);
    initial = selected('post.published', 'tag.edited');
    const installation = await ghost.install(wire);
    await db('app_installations').where({ id: installation }).update({ status: 'suspended' });
    nock.cleanAll();
    await serve('com.example.podcast', ['post:read']);
    await ghost.approve(installation, 0);
    const current = await (await wire.request('read', { installation })).json();
    assert.deepEqual(
      current.events.map((e: { event: string }) => e.event),
      ['post.published'],
    );
    assert.equal(current.reason, 'revoked');
  });

  it('rechecks the approved grant after claiming a delivery', async () => {
    initial = selected('post.deleted', 'post.published');
    const installation = await ghost.install(wire);
    const { id } = await draft();
    await writeFields(installation, id, [{ key: 'document_uri', value: migratedUri }]);
    await agent.delete('posts/' + id + '/').expectStatus(204);
    outcome = 503;
    await worker.sweep();
    clock += 10000;
    const row = await worker.claim(installation);
    assert(row);
    assert.equal(row.snapshot?.document_uri, migratedUri);
    await db.raw(
      "UPDATE app_installation_manifests SET manifest=JSON_SET(manifest, '$.scopes', JSON_ARRAY()) WHERE installation_id=?",
      [installation],
    );
    await worker.deliver(row);
    assert.equal(received.length, 2);
    assert.deepEqual(await queue(), []);
    assert.equal((await (await wire.request('read', { installation })).json()).reason, 'revoked');
  });

  it('revokes immediately, cancels content and retries cleanup against the retired installation', async () => {
    initial = selected('post.deleted', 'post.published');
    const installation = await ghost.install(wire);
    const post = await publish();
    await writeFields(installation, post.id, [{ key: 'document_uri', value: migratedUri }]);
    await agent.delete('posts/' + post.id + '/').expectStatus(204);
    assert.equal((await queue())[1].snapshot.document_uri, migratedUri);
    await ghost.uninstall(installation);
    assert.equal((await wire.request('read', { installation })).status, 403);
    assert.deepEqual(
      (await queue()).map((r) => r.topic),
      ['uninstall'],
    );
    outcome = 404;
    await wake();
    const replacement = await ghost.install(wire);
    assert.notEqual(replacement, installation);
    const previous = await db('spike_targets').where({ installation }).first();
    await db('spike_targets').where({ installation }).update({ namespace_id: null });
    await db('spike_targets')
      .where({ installation: replacement })
      .update({ namespace_id: previous.namespace_id });
    clock += 10000;
    outcome = 204;
    await wake();
    const cleanup = received.filter((r) => r.purpose === 'uninstall');
    assert(!JSON.stringify(received).includes(migratedUri));
    assert.equal(cleanup.length, 2);
    assert.deepEqual(cleanup[0].message, cleanup[1].message);
    assert.equal(cleanup[1].message.installation, installation);
    assert.deepEqual(Object.keys(cleanup[1].message).sort(), ['id', 'installation', 'occurred_at']);
    assert.equal((await wire.request('read', { installation: replacement })).status, 200);
  });

  it('sends cleanup for backend discovery even without handshake or subscriptions', async () => {
    const installation = await ghost.install(wire, false);
    const { token } = await ghost.token(installation);
    await agent
      .get('posts/')
      .header('Authorization', 'Bearer ' + token)
      .expectStatus(200);
    await ghost.uninstall(installation);
    await wake();
    assert.deepEqual(
      received.map((r) => r.purpose),
      ['uninstall'],
    );
  });

  it('requires no subscriptions for cleanup and sends nothing to an uncontacted backend', async () => {
    const silent = await ghost.install(wire, false);
    await ghost.uninstall(silent);
    initial = [];
    const installation = await ghost.install(wire);
    await ghost.uninstall(installation);
    await wake();
    assert.deepEqual(
      received.map((r) => r.purpose),
      ['install', 'uninstall'],
    );
    assert.equal(received[1].message.installation, installation);
  });

  it('bounds backlog and retry age, records a visible gap and keeps the installation after 410', async () => {
    const installation = await ghost.install(wire);
    await db('spike_targets').where({ installation }).update({ capacity: 1 });
    await publish();
    await publish();
    const read = async () => (await wire.request('read', { installation })).json();
    assert.equal((await read()).reason, 'overflow');
    assert.equal((await queue()).length, 1);
    clock += 86410000;
    await worker.sweep();
    assert.equal((await read()).reason, 'expired');
    assert.equal(received.length, 1);
    clock = Date.now();
    outcome = 410;
    await publish();
    await worker.sweep();
    outcome = 204;
    await publish();
    await worker.sweep();
    const state = await read();
    assert.equal(state.reason, 'http-410');
    assert.equal(state.gaps, 3);
    assert.equal(received.length, 3);
    assert.deepEqual(await queue(), []);
  });
});
