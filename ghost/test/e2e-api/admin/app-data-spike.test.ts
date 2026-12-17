import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import type { Knex } from 'knex';
import { load } from 'cheerio';
import { transactionsWaitingOn } from '../../utils/lock-waits';
import { write } from '../../utils/app-data-spike/fields';
import { migrateOnboarding } from '../../utils/app-data-spike/network';
import { renderer } from '../../utils/app-data-spike/render';
import nock from 'nock';
import supertest from 'supertest';
import { CHALLENGE_PATH } from '@tryghost/app-contracts/identity';
const {
  agentProvider,
  fixtureManager,
  mockManager,
}: typeof import('../../utils/e2e-framework') = require('../../utils/e2e-framework');
import {
  answerTestChallenge,
  generateTestAppKeys,
  signTestManifest,
  type TestAppKeys,
} from '../../utils/app-identity';
import { issueTestAppToken } from '../../utils/app-installations';
import { setup, teardown } from '../../utils/app-data-spike/schema';
import { api, includeApps } from '../../utils/app-data-spike/http';
import { lifecycle, pending } from '../../utils/app-data-spike/installation';
import {
  documentRel,
  publication,
  type Approval,
  grants,
  unpack,
} from '../../utils/app-data-spike/policy';

const models = require('../../../core/server/models');
const config = require('../../../core/shared/config');
const approval: Approval = {
  metadata: true,
  verification: true,
  injection: true,
  origins: ['https://cdn.example.com'],
};
const none: Approval = { metadata: false, verification: false, injection: false, origins: [] };
const doc = 'at://did:plc:abc123/site.standard.document/imported-key';
const pub = 'at://did:plc:abc123/site.standard.publication/pub';
const metadata = { links: [{ rel: documentRel, href: doc }] };
const verification = { [publication]: pub };
const asset = { src: 'https://cdn.example.com/widget.js', placement: 'foot' };
const text = (key: string) => ({ key, type: 'short_text' });

describe.skipIf(
  process.env.GHOST_APP_DATA_SPIKE !== '1' || config.get('auth:engine') !== 'better-auth',
)('App data spike', () => {
  let server: Awaited<ReturnType<typeof agentProvider.getAgentsWithFrontend>>;
  let db: Knex;
  let keys: TestAppKeys;
  let owner: string;
  let other: string;
  let routes: ReturnType<typeof api>;
  let apps: ReturnType<typeof lifecycle>;
  const keyring = { current: 'a', keys: new Map([['a', randomBytes(32)]]) };
  let index = 0;
  let ready = false;
  let site: ReturnType<typeof renderer>;
  let restoreTheme: () => void;
  async function install(
    options: {
      app?: string;
      grants?: Approval;
      scopes?: string[];
      signer?: TestAppKeys;
      recovery?: 'accept-transfer';
    } = {},
  ) {
    index += 1;
    const signer = options.signer ?? keys;
    const origin = 'https://app' + index + '.example.com';
    const url = origin + '/ghost-app.json';
    const app = options.app ?? 'com.example.sample' + index;
    const scopes = options.scopes ?? ['post:read', 'post:browse'];
    const signed = await signTestManifest(
      {
        id: app,
        name: 'Example',
        description: 'App data test.',
        author: { name: 'Example', url: 'https://example.com' },
        accent_color: '#ff5500',
        icon: { name: 'audio-lines' },
        surfaces: [{ type: 'admin_page', url: '/admin' }],
        scopes,
        identity_key: signer.identity.publicJwk,
        backend_key: signer.backend.publicJwk,
        development: false,
        manifest_url: url,
      },
      signer.identity,
    );
    nock(origin).persist().get('/ghost-app.json').reply(200, signed);
    nock(origin)
      .persist()
      .post(CHALLENGE_PATH)
      .reply(async (_uri, body) => [
        200,
        await answerTestChallenge(
          typeof body === 'string' ? body : JSON.stringify(body),
          signer.backend,
          origin + CHALLENGE_PATH,
        ),
      ]);
    const { id } = await apps.install(url, options.grants ?? approval, options.recovery);
    const token = routes.backend(id);
    const path = '/apps/' + app + '/';
    const request = (bearer: string) => ({
      get: (part: string) =>
        supertest(routes.app)
          .get(path + part + '/')
          .auth(bearer, { type: 'bearer' }),
      put: (part: string, data: object) =>
        supertest(routes.app)
          .put(path + part + '/')
          .auth(bearer, { type: 'bearer' })
          .send(data),
      del: (part: string) =>
        supertest(routes.app)
          .delete(path + part + '/')
          .auth(bearer, { type: 'bearer' }),
    });
    const frame = async (userId = owner) => {
      const issued = await issueTestAppToken(db, {
        installationId: id,
        userId,
        clientScopes: scopes,
      });
      return { ...request(issued.token), token: issued.token };
    };
    return {
      ...request(token),
      id,
      app,
      origin,
      request,
      frame,
      token,
      staff: (user: string) => request(routes.backend(id, user)),
      define: (r: string, ...definitions: object[]) =>
        request(token).put('metafields/' + r, { definitions }),
    };
  }

  async function post(publish = false) {
    const res = await server.adminAgent
      .post('posts/')
      .body({
        posts: [{ title: 'Probe ' + randomUUID(), status: publish ? 'published' : 'draft' }],
      })
      .expectStatus(201);
    return res.body.posts[0] as { id: string; slug: string; updated_at: string };
  }
  beforeAll(async () => {
    server = await agentProvider.getAgentsWithFrontend();
    await fixtureManager.init('users', 'posts', 'api_keys');
    await server.contentAPIAgent.authenticate();
    await server.adminAgent.loginAsOwner();
    db = models.Base.knex;
    owner = fixtureManager.get('users', 0).id;
    other = fixtureManager.get('users', 1).id;
    keys = await generateTestAppKeys();
    await setup(db);
    ready = true;
    routes = api(db, keyring, async (url, authorization) => {
      const response = await server.adminAgent
        .get(url)
        .header('Authorization', authorization)
        .expectStatus(200);
      return response.body;
    });
    apps = lifecycle(db, owner);
    site = renderer(db);
    restoreTheme = site.hookTheme();
  });
  afterEach(async () => {
    nock.cleanAll();
    if (ready) {
      const ids = await db('probe_policy').pluck('installation');
      for (const id of ids) {
        await apps.uninstall(id, true);
      }
    }
  });
  afterAll(async () => {
    restoreTheme?.();
    mockManager.restore();
    if (ready) {
      await teardown(db);
    }
    await server?.ghostServer.stop();
  });

  it('stores a site setting on a verified installation', async () => {
    const a = await install();
    await a.define('site', text('label')).expect(200);
    await a.put('site', { metafields: { label: 'Example' } }).expect(200);
    assert.deepEqual((await a.get('site').expect(200)).body, { metafields: { label: 'Example' } });
  });

  it('keeps preferences personal and backend writes distinct from frame reads', async () => {
    const a = await install({ app: 'org.example.network', scopes: [] });
    await a
      .define(
        'users',
        { key: 'dismissed', type: 'boolean', access: { client: 'read' } },
        text('cursor'),
      )
      .expect(200);
    const frame = await a.frame();
    await frame.put('users/me', { metafields: { dismissed: false } }).expect(403);
    await a.put('users/me', { metafields: { dismissed: true } }).expect(403);
    await a
      .staff(owner)
      .put('users/me', { metafields: { dismissed: true, cursor: 'internal' } })
      .expect(200);
    const first = await frame.get('users/me').expect(200);
    assert.deepEqual(first.body, { metafields: { dismissed: true } });
    await a
      .staff(owner)
      .put('users/me', { metafields: { cursor: 'changed' } })
      .expect(200);
    assert.equal((await frame.get('users/me')).headers.etag, first.headers.etag);
    assert.deepEqual((await a.staff(other).get('users/me').expect(200)).body, { metafields: {} });
  });

  it('updates only its own namespace with post:read and refuses anonymous or mismatched tokens', async () => {
    const a = await install();
    const b = await install({ scopes: [] });
    const p = await post();
    const path = 'posts/' + p.id;
    await a.define('posts', text('cursor')).expect(200);
    await a.put(path, { metafields: { cursor: 'private' } }).expect(200);
    await b.get(path).expect(403);
    await a.request(b.token).get(path).expect(403);
    await supertest(routes.app)
      .get('/apps/' + a.app + '/' + path + '/')
      .expect(401);
    await a.get('pages/' + p.id).expect(404);
    const current = (await server.adminAgent.get(path + '/').expectStatus(200)).body.posts[0];
    assert.equal(current.updated_at, p.updated_at);
    assert.equal(current.apps, undefined);
    assert(!JSON.stringify(current).includes('"cursor"'));
  });

  it('checks the complete merged state, with no rewrite of hidden or omitted fields', async () => {
    const a = await install();
    const p = await post();
    const path = 'posts/' + p.id;
    await a.define('posts', text('hash'), { key: 'body', type: 'long_text' }).expect(200);
    const original = { metafields: { hash: 'one' }, web_metadata: metadata };
    await a.put(path, original).expect(200);
    await a
      .put(path, {
        metafields: { hash: 'two' },
        code_injection: { scripts: [{ ...asset, src: 'https://other.example.com/evil.js' }] },
      })
      .expect(403);
    await a
      .put(path, { metafields: { body: 'é'.repeat(32765) }, web_metadata: { links: [] } })
      .expect(413);
    assert.deepEqual((await a.get(path)).body, original);
    await a.put(path, { metafields: { hash: 'x'.repeat(256) } }).expect(422);
    await a.put(path, { metafields: { hash: 'two' } }).expect(200);
    assert.deepEqual((await a.get(path)).body.web_metadata, metadata);
    await a.put(path, { metafields: { hash: null }, web_metadata: { links: [] } }).expect(200);
    assert.deepEqual((await a.get(path)).body, { metafields: {}, web_metadata: { links: [] } });
  });

  it('serialises two first writes using the same ETag and ignores post-only edits', async () => {
    const a = await install();
    const p = await post();
    const path = 'posts/' + p.id;
    await a.define('posts', text('cursor')).expect(200);
    const tag = (await a.get(path)).headers.etag;
    await server.adminAgent
      .put(path + '/')
      .body({ posts: [{ title: 'Editorial change', updated_at: p.updated_at }] })
      .expectStatus(200);
    const results = await Promise.all(
      ['one', 'two'].map((cursor) => a.put(path, { metafields: { cursor } }).set('If-Match', tag)),
    );
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 412]);
    assert.deepEqual((await a.get(path)).body, results.find((r) => r.status === 200)?.body);
  });

  it('supports repeatable migrations and counts archived definitions against the cap', async () => {
    const a = await install();
    const defs = Array.from({ length: 25 }, (_, i) => text('field_' + i));
    await a.define('posts', ...defs).expect(200);
    await a.define('posts', ...defs).expect(200);
    await a.define('posts', { ...defs[0], archived: true }).expect(200);
    await a.define('posts', { key: 'field_0', type: 'boolean' }).expect(409);
    await a.define('posts', text('extra')).expect(409);
    await a
      .define('site', ...Array.from({ length: 100 }, (_, i) => text('field_' + i)))
      .expect(200);
    await a.define('site', text('extra')).expect(409);
  });

  it('renders Standard.site and scoped assets through a real Ghost theme without exposing private state', async () => {
    const a = await install();
    const p = await post(true);
    const another = await post(true);
    await a.define('posts', text('cursor')).expect(200);
    await a
      .put('site', {
        well_known: verification,
        web_metadata: { links: [{ rel: publication, href: pub }] },
        code_injection: { stylesheets: [{ href: a.origin + '/style.css' }] },
      })
      .expect(200);
    const value = 'x" onload="bad & <script>';
    await a
      .put('posts/' + p.id, {
        metafields: { cursor: 'private-abc' },
        web_metadata: metadata,
        code_injection: { scripts: [{ ...asset, attributes: { 'data-site': value } }] },
      })
      .expect(200);
    const page = await server.frontendAgent.get('/' + p.slug + '/').expect(200);
    const $ = load(page.text);
    assert.equal($('head link[rel="site.standard.document"]').attr('href'), doc);
    assert.equal($('head link[rel="site.standard.publication"]').attr('href'), pub);
    assert.equal($('link[href="' + a.origin + '/style.css"]').length, 1);
    const widget = $('body script[src="' + asset.src + '"]');
    assert.equal(widget.length, 1);
    assert.equal(widget.attr('data-site'), value);
    assert(!widget.attr('onload'));
    assert(!page.text.includes('private-abc'));
    const content = await server.contentAPIAgent.get('posts/' + p.id + '/').expectStatus(200);
    assert.equal(content.body.posts[0].apps, undefined);
    assert(!JSON.stringify(content.body).includes('private-abc'));
    assert(!JSON.stringify(content.body).includes(asset.src));
    const otherPage = await server.frontendAgent.get('/' + another.slug + '/').expect(200);
    assert(!otherPage.text.includes(asset.src));
    assert(!otherPage.text.includes(doc));
    await supertest(site.wellKnown)
      .get('/.well-known/' + publication)
      .expect(200, pub);
  });

  it('drops removed origins from warm HTML and CSP inputs, preserving the entries', async () => {
    const a = await install();
    await a.put('site', { code_injection: { scripts: [asset] } }).expect(200);
    const warm = await site.render();
    assert(warm.foot.includes(asset.src));
    assert.deepEqual(warm.sources.script, approval.origins);
    assert.equal(await site.render(), warm);
    await apps.change(a.id, { ...approval, origins: [] });
    const cold = await site.render();
    assert.equal(cold.foot, '');
    assert.equal(cold.entries[0].reason, 'origin removed');
    assert.deepEqual(cold.sources.script, []);
    await a.put('site', { code_injection: { scripts: [asset] } }).expect(403);
    await apps.change(a.id, approval);
    assert((await site.render()).foot.includes(asset.src));
    await apps.change(a.id, none);
    assert.equal((await site.render()).entries[0].reason, 'permission removed');
    await apps.change(a.id, approval, 'suspended');
    await a.get('site').expect(403);
    assert.equal((await site.render()).foot, '');
    await apps.change(a.id, approval, 'blocked');
    assert.equal((await site.render()).foot, '');
    await apps.change(a.id, approval);
    assert.equal((await site.render()).foot, warm.foot);
  });

  it('serves approved output and reserves the proof while a manifest awaits approval', async () => {
    const a = await install();
    const b = await install();
    const p = await post(true);
    await a
      .put('site', { well_known: verification, code_injection: { scripts: [asset] } })
      .expect(200);
    await a.put('posts/' + p.id, { web_metadata: metadata }).expect(200);
    const warm = await site.render(p.id);
    const proposed = { ...approval, origins: [...approval.origins, 'https://new.example.com'] };
    await apps.change(a.id, proposed, 'suspended');
    await a.get('site').expect(403);
    await a.put('site', { code_injection: { scripts: [] } }).expect(403);
    await a.get('subscriptions').expect(403);
    assert.deepEqual(await site.render(p.id), warm);
    const page = await server.frontendAgent.get('/' + p.slug + '/').expect(200);
    assert(page.text.includes(asset.src));
    assert(page.text.includes(doc));
    await supertest(site.wellKnown)
      .get('/.well-known/' + publication)
      .expect(200, pub);
    await b.put('site', { well_known: verification }).expect(409);

    await apps.change(a.id, { ...proposed, origins: ['https://new.example.com'] }, 'suspended');
    const reduced = await site.render(p.id);
    assert.equal(reduced.foot, '');
    assert.deepEqual(reduced.sources.script, []);
    assert(reduced.head.includes(doc));
    assert.equal(reduced.claim, pub);
    await apps.change(a.id, proposed, 'suspended');
    assert.equal((await site.render(p.id)).foot, '');
    await apps.change(a.id, proposed);
    assert.deepEqual(await site.render(p.id), warm);
    await apps.change(a.id, proposed, 'blocked');
    assert.equal((await site.render(p.id)).head, '');
    await supertest(site.wellKnown)
      .get('/.well-known/' + publication)
      .expect(404);
  });

  it('requires the section grant even for clearing previously stored output', async () => {
    const a = await install();
    await a
      .put('site', {
        well_known: verification,
        code_injection: { scripts: [asset] },
        web_metadata: { links: [{ rel: publication, href: pub }] },
      })
      .expect(200);
    await apps.change(a.id, none);
    await a.put('site', { code_injection: { scripts: [] } }).expect(403);
    await a.put('site', { web_metadata: { links: [] } }).expect(403);
    await a.put('site', { well_known: { [publication]: null } }).expect(403);
    assert.equal((await site.render()).foot, '');
    await apps.change(a.id, approval);
    const restored = await site.render();
    assert(restored.head.includes(pub));
    assert(restored.foot.includes(asset.src));
    assert.equal(restored.claim, pub);
  });

  it('gates metadata, script and domain verification separately and rejects unsafe shapes', async () => {
    const a = await install({ grants: { ...none, metadata: true } });
    await a.put('site', { well_known: verification }).expect(403);
    await a.put('site', { code_injection: { scripts: [asset] } }).expect(403);
    await a
      .put('site', { web_metadata: { meta: [{ name: 'theme-color', content: '#112233' }] } })
      .expect(200);
    for (const invalid of [
      { web_metadata: { links: [{ rel: 'canonical', href: 'https://example.com/' }] } },
      { web_metadata: { meta: [{ 'http-equiv': 'refresh', content: '0' }] } },
      { code_injection: { html: '<script></script>' } },
      { code_injection: { scripts: [{ ...asset, attributes: { onload: 'bad' } }] } },
      { code_injection: { scripts: [{ ...asset, src: 'javascript:void(0)' }] } },
      { well_known: { 'atproto-did': 'test' } },
    ]) {
      await a.put('site', invalid).expect(422);
    }
  });

  it('serialises two apps claiming one verification address, then allows a handoff', async () => {
    const a = await install();
    const b = await install();
    const results = await Promise.all(
      [a, b].map((client) => client.put('site', { well_known: verification })),
    );
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
    const [winner, otherApp] = results[0].status === 200 ? [a, b] : [b, a];
    await winner.put('site', { well_known: { [publication]: null } }).expect(200);
    await otherApp.put('site', { well_known: verification }).expect(200);
    const path = '/.well-known/' + publication;
    const subdir = supertest(renderer(db, '/news').wellKnown);
    await subdir.get(path).expect(404);
    await subdir.get('/news' + path).expect(404);
    await subdir.get(path + '/news').expect(200, pub);
    await apps.uninstall(otherApp.id, true);
    await subdir.get(path + '/news').expect(404);
  });

  it('encrypts credentials with versioned keys and binds ciphertext to its name', async () => {
    const a = await install();
    const frame = await a.frame();
    const path = 'secrets/oauth';
    const value = randomUUID();
    await frame.get('secrets').expect(403);
    await a.staff(owner).get(path).expect(403);
    await a.put(path, { value }).expect(200, { set: true });
    await a.get('secrets').expect(200, { names: ['oauth'] });
    const old = (await db('probe_secrets').where({ installation: a.id, name: 'oauth' }).first())
      .envelope;
    assert(!old.includes(value));
    assert(!JSON.stringify((await a.get('site')).body).includes(value));
    try {
      keyring.current = 'b';
      keyring.keys.set('b', randomBytes(32));
      await a.get(path).expect(200, { value });
      await a.put(path, { value: 'rotated' }).expect(200);
      const current = (
        await db('probe_secrets').where({ installation: a.id, name: 'oauth' }).first()
      ).envelope;
      assert.equal(JSON.parse(current).version, 'b');
      await db('probe_secrets').insert({
        installation: a.id,
        name: 'different',
        envelope: current,
      });
      await a.get(path).expect(200, { value: 'rotated' });
      await a.get('secrets/different').expect(503, { code: 'INVALID_ENVELOPE' });
      const b = await install();
      await db('probe_secrets').insert({ installation: b.id, name: 'oauth', envelope: current });
      await b.get(path).expect(503, { code: 'INVALID_ENVELOPE' });
      keyring.keys.delete('b');
      await a.get(path).expect(503);
      await a.del(path).expect(200);
      await a.get(path).expect(404);
    } finally {
      keyring.current = 'a';
    }
  });

  it('reconnects retained values, rejects old credentials and never resurrects secrets', async () => {
    const a = await install();
    await a
      .define('site', text('label'), { ...text('temporary'), retention: 'installation' })
      .expect(200);
    await a
      .put('site', {
        metafields: { label: 'keep', temporary: 'drop' },
        code_injection: { scripts: [asset] },
      })
      .expect(200);
    await a.put('secrets/oauth', { value: 'external' }).expect(200);
    const frame = await a.frame();
    await apps.uninstall(a.id);
    assert.equal((await site.render()).foot, '');
    const b = await install({ app: a.app, grants: none });
    await a.get('site').expect(403);
    await frame.get('site').expect(401);
    await b.get('secrets/oauth').expect(404);
    assert.deepEqual((await b.get('site')).body, { metafields: { label: 'keep' } });
    assert.equal((await site.render()).foot, '');
    await apps.change(b.id, approval);
    assert((await site.render()).foot.includes(asset.src));
    const tag = (await b.get('site')).headers.etag;
    await apps.uninstall(b.id);
    const c = await install({ app: a.app });
    await c
      .put('site', { metafields: { label: 'stale' } })
      .set('If-Match', tag)
      .expect(412);
    await apps.uninstall(c.id, true);
    const d = await install({ app: a.app });
    assert.deepEqual((await d.get('site')).body, { metafields: {} });
    assert.equal((await d.get('metafields/site')).body.definitions.length, 0);
  });

  it('requires explicit recovery for a new signer with retained fields', async () => {
    const a = await install();
    await a.define('site', text('label')).expect(200);
    await a.put('site', { metafields: { label: 'retained' } }).expect(200);
    await apps.uninstall(a.id);
    const replacement = { app: a.app, signer: await generateTestAppKeys() };
    await assert.rejects(install(replacement), /TRANSFER_REQUIRES_APPROVAL/);
    const b = await install({ ...replacement, recovery: 'accept-transfer' });
    assert.equal((await b.get('site')).body.metafields.label, 'retained');
  });

  it('uses existing permanent cleanup for a replacement that needs a fresh start', async () => {
    const a = await install();
    await a.define('site', text('label')).expect(200);
    await a
      .put('site', { metafields: { label: 'retained' }, well_known: verification })
      .expect(200);
    await apps.uninstall(a.id);
    const replacement = { app: a.app, signer: await generateTestAppKeys() };
    await assert.rejects(install(replacement), /TRANSFER_REQUIRES_APPROVAL/);
    await apps.purgeRetired(a.id);
    const b = await install(replacement);
    await b.get('site').expect(200, { metafields: {} });
    assert.equal((await site.render()).claim, null);
  });

  async function subscribe(a: Awaited<ReturnType<typeof install>>, names = ['post.deleted']) {
    const initial = await a.get('subscriptions').expect(200);
    return await a
      .put('subscriptions', { events: names.map((event) => ({ event })) })
      .set('If-Match', initial.headers.etag)
      .expect(200);
  }

  it('requires a current subscription validator, preserving IDs only for unchanged topics', async () => {
    const a = await install();
    const first = await subscribe(a);
    await a.put('subscriptions', { events: [] }).expect(428);
    await a.put('subscriptions', { events: [] }).set('If-Match', '*').expect(428);
    const second = await subscribe(a, ['post.deleted', 'post.edited']);
    assert.equal(first.body.events[0].id, second.body.events[0].id);
    await a.put('subscriptions', { events: [] }).set('If-Match', first.headers.etag).expect(412);
    await subscribe(a, []);
    const last = await subscribe(a);
    assert.notEqual(last.headers.etag, first.headers.etag);
    assert.notEqual(last.body.events[0].id, first.body.events[0].id);
  });

  it('captures complete, isolated snapshots above 64 KiB before the actual Admin delete cascades', async () => {
    const a = await install();
    const b = await install();
    await subscribe(a);
    await subscribe(b);
    const p = await post();
    await a.define('posts', { key: 'payload', type: 'long_text' }).expect(200);
    const state = {
      metafields: { payload: 'a'.repeat(65522) },
      web_metadata: metadata,
      code_injection: { scripts: [asset] },
    };
    assert.equal(Buffer.byteLength(JSON.stringify(state.metafields)), 65536);
    await a.put('posts/' + p.id, state).expect(200);
    await a.put('secrets/oauth', { value: 'external' }).expect(200);
    await b
      .define('posts', text('cursor'), { key: 'flag', type: 'boolean' }, text('literal'))
      .expect(200);
    const otherValues = { cursor: 'other', flag: false, literal: 'false' };
    await b.put('posts/' + p.id, { metafields: otherValues }).expect(200);
    await server.adminAgent.delete('posts/' + p.id + '/').expectStatus(204);
    assert.equal((await db('probe_posts_values').where({ post_id: p.id })).length, 0);
    const queue = await pending(db, a.id);
    assert.equal(queue.length, 1);
    await apps.change(a.id, { ...approval, origins: [] });
    assert.deepEqual(await pending(db, a.id), queue);
    assert.deepEqual(queue[0].deletion, { reason: 'deleted', ...state });
    assert.deepEqual((await pending(db, b.id))[0].deletion, {
      reason: 'deleted',
      metafields: otherValues,
    });
    await subscribe(a, []);
    assert.deepEqual(await pending(db, a.id), []);
    await apps.uninstall(b.id, true);
    const reinstalled = await install({ app: b.app });
    await subscribe(reinstalled);
    assert.deepEqual(await pending(db, reinstalled.id), []);
  });

  it('rolls back deletes and captures a bulk delete once per resource, including empty state', async () => {
    const a = await install();
    await subscribe(a);
    const ids = [(await post()).id, (await post()).id];
    await a.put('posts/' + ids[0], { web_metadata: metadata }).expect(200);
    await assert.rejects(
      db.transaction(async (trx) => {
        await models.Post.destroy({ id: ids[0], transacting: trx, context: { user: owner } });
        assert.equal((await trx('probe_deletions')).length, 1);
        throw new Error('Cancel');
      }),
      /Cancel/,
    );
    assert.deepEqual(await pending(db, a.id), []);
    assert.deepEqual((await a.get('posts/' + ids[0])).body.web_metadata, metadata);
    const filter = encodeURIComponent("id:['" + ids.join("','") + "']");
    await server.adminAgent.delete('posts/?filter=' + filter).expectStatus(200);
    const messages = await pending(db, a.id);
    assert.equal(messages.length, 2);
    assert.deepEqual(messages.find((m) => m.id === ids[0])?.deletion.web_metadata, metadata);
    assert.deepEqual(messages.find((m) => m.id === ids[1])?.deletion, {
      reason: 'deleted',
      metafields: {},
    });
    await apps.change(a.id, approval, 'suspended');
    await apps.change(a.id, approval);
    assert.deepEqual(await pending(db, a.id), []);
  });

  it('does not duplicate fields on copy and keeps them when changing resource type', async () => {
    const a = await install();
    const p = await post();
    await a.put('posts/' + p.id, { web_metadata: metadata }).expect(200);
    const copy = await server.adminAgent.post('posts/' + p.id + '/copy/').expectStatus(201);
    assert.deepEqual((await a.get('posts/' + copy.body.posts[0].id).expect(200)).body, {
      metafields: {},
    });
    await db('posts').where({ id: p.id }).update({ type: 'page' });
    await a.get('posts/' + p.id).expect(404);
    assert.deepEqual((await a.get('pages/' + p.id).expect(200)).body.web_metadata, metadata);
  });

  it('migrates only Network choices once per staff user without overwriting false', async () => {
    const a = await install({ app: 'org.example.network', scopes: [] });
    const names = ['welcome_steps_finished', 'explore_explainer_closed'];
    await a
      .define(
        'users',
        ...names.map((key) => ({ key, type: 'boolean', access: { client: 'read' } })),
      )
      .expect(200);
    const legacy = {
      other: 'unrelated',
      apOnboarding: { welcomeStepsFinished: true, exploreExplainerClosed: false },
    };
    const otherBefore = await db('users').where({ id: other }).first('accessibility');
    const previous = await db('users').where({ id: owner }).first('accessibility');
    assert(previous);
    try {
      await db('users')
        .where({ id: owner })
        .update({ accessibility: JSON.stringify(legacy) });
      await a
        .staff(owner)
        .put('users/me', { metafields: { welcome_steps_finished: false } })
        .expect(200);
      await Promise.all([migrateOnboarding(db, a.id, owner), migrateOnboarding(db, a.id, owner)]);
      const frame = await a.frame();
      await frame.get('users/me').expect(200, {
        metafields: { welcome_steps_finished: false, explore_explainer_closed: false },
      });
      await a.staff(other).get('users/me').expect(200, { metafields: {} });
      await db('users')
        .where({ id: other })
        .update({
          accessibility: JSON.stringify({ apOnboarding: { welcomeStepsFinished: true } }),
        });
      await migrateOnboarding(db, a.id, other);
      await a
        .staff(other)
        .get('users/me')
        .expect(200, { metafields: { welcome_steps_finished: true } });
      await frame.put('metafields/users', { definitions: [] }).expect(403);
      await frame.get('metafields/users').expect(403);
    } finally {
      await db('users').where({ id: owner }).update({ accessibility: previous.accessibility });
      await db('users').where({ id: other }).update({ accessibility: otherBefore.accessibility });
    }
  });

  it('uses the same visibility for includes on actual scoped post and collection responses', async () => {
    const a = await install();
    const b = await install();
    const p = await post();
    await a
      .define('posts', { ...text('label'), access: { client: 'read' } }, text('cursor'))
      .expect(200);
    await a
      .put('posts/' + p.id, { metafields: { label: 'readable', cursor: 'internal' } })
      .expect(200);
    await b.put('posts/' + p.id, { web_metadata: metadata }).expect(200);
    const frame = await a.frame();
    const actor = { installation: a.id, kind: 'backend' as const };
    const [full] = await includeApps(db, actor, [p], false);
    assert.deepEqual(full.apps[a.app], (await a.get('posts/' + p.id).expect(200)).body);
    const direct = await frame.get('posts/' + p.id).expect(200);
    for (const collection of [true, false]) {
      const url = collection ? '/posts/' : '/posts/' + p.id + '/';
      const response = await supertest(routes.app)
        .get(url + '?include=apps')
        .auth(frame.token, { type: 'bearer' })
        .expect(200);
      const posts = response.body.posts;
      const entry = posts.find((row: { id: string }) => row.id === p.id);
      assert.deepEqual(entry?.apps, { [a.app]: direct.body });
      assert(!JSON.stringify(posts).includes('internal"'));
      assert(!JSON.stringify(posts).includes(b.app));
    }
  });

  it('retains the site default when a post clears its own assets', async () => {
    const a = await install();
    const p = await post();
    await a.put('site', { code_injection: { scripts: [asset] } }).expect(200);
    const path = 'posts/' + p.id;
    await a
      .put(path, { code_injection: { scripts: [{ ...asset, src: a.origin + '/local.js' }] } })
      .expect(200);
    const local = await site.render(p.id);
    assert.deepEqual(
      local.entries.map((e) => e.target),
      ['site', p.id],
    );
    await a.put(path, { code_injection: { scripts: [] } }).expect(200);
    assert.deepEqual(
      (await site.render(p.id)).entries.map((e) => e.target),
      ['site'],
    );
  });

  it('does not make private recovery depend on an exclusive verification claim', async () => {
    const a = await install();
    const b = await install();
    await a.define('site', text('remote')).expect(200);
    await a
      .put('site', { metafields: { remote: 'retained' }, well_known: verification })
      .expect(200);
    await apps.uninstall(a.id);
    const changed = pub + '2';
    await b.put('site', { well_known: { [publication]: changed } }).expect(200);
    const reconnected = await install({ app: a.app });
    assert.equal((await site.render()).claim, changed);
    assert.equal((await site.render()).issues[0].app, a.app);
    assert.equal((await reconnected.get('site').expect(200)).body.metafields.remote, 'retained');
    await reconnected.put('site', { well_known: verification }).expect(409);
    await b.put('site', { well_known: { [publication]: null } }).expect(200);
    assert.equal((await site.render()).claim, null);
    await apps.change(reconnected.id, { ...approval, origins: [] });
    assert.equal((await site.render()).claim, null);
    await apps.uninstall(reconnected.id);
    const retry = await install({ app: a.app });
    assert.equal((await site.render()).claim, null);
    await retry.put('site', { well_known: verification }).expect(200);
    assert.equal((await site.render()).claim, pub);
  });

  it('requires current post access to emit retained post output after reinstall', async () => {
    const a = await install();
    const p = await post();
    await a
      .put('posts/' + p.id, { web_metadata: metadata, code_injection: { scripts: [asset] } })
      .expect(200);
    await apps.uninstall(a.id);
    const b = await install({ app: a.app, scopes: [] });
    await b.get('posts/' + p.id).expect(403);
    const page = await site.render(p.id);
    assert.equal(page.foot, '');
    assert.equal(page.head, '');
    await apps.uninstall(b.id);
    await install({ app: a.app });
    assert((await site.render(p.id)).head.includes(doc));
  });

  it('isolates malformed output without breaking other apps or the theme', async () => {
    const a = await install();
    const b = await install();
    const p = await post(true);
    await a.put('site', { code_injection: { scripts: [asset] } }).expect(200);
    await b.put('posts/' + p.id, { web_metadata: metadata }).expect(200);
    await db('probe_site_values').where({ namespace: a.app }).update({ value_text: '{' });
    const page = await server.frontendAgent.get('/' + p.slug + '/').expect(200);
    assert(!page.text.includes(asset.src));
    assert(page.text.includes(doc));
    assert(load(page.text)('head link[rel="canonical"]').length);
    assert.equal((await site.render(p.id)).issues[0].reason, 'invalid output');
  });

  it('removes a revoked source from both the page and its report-only header on a warm render', async () => {
    const a = await install();
    const p = await post(true);
    const frontend = supertest(site.withReport(server.ghostServer.rootApp));
    await a
      .put('posts/' + p.id, {
        code_injection: { scripts: [asset], stylesheets: [{ href: a.origin + '/a.css' }] },
      })
      .expect(200);
    const get = () => frontend.get('/' + p.slug + '/').expect(200);
    const header = 'content-security-policy-report-only';
    for (const page of [await get(), await get()]) {
      assert(page.text.includes(asset.src));
      assert(page.headers[header].includes(approval.origins[0]));
      assert(page.headers[header].includes(a.origin));
    }
    await apps.change(a.id, { ...approval, origins: [] });
    const after = await get();
    assert(!after.text.includes(asset.src));
    assert(!after.headers[header].includes(approval.origins[0]));
    assert(after.headers[header].includes(a.origin));
  });

  it('checks a staff exchange against the current actor and the approved post scope', async () => {
    const a = await install();
    const p = await post();
    await a.define('posts', text('label')).expect(200);
    await a
      .staff(owner)
      .put('posts/' + p.id, { metafields: { label: 'selected' } })
      .expect(200);
    const missing = '000000000000000000000000';
    await a
      .staff(missing)
      .get('posts/' + p.id)
      .expect(403);
    await a.staff(missing).get('site').expect(403);
    const b = await install({ scopes: [] });
    await b.get('posts/' + missing).expect(403);
    await b
      .staff(owner)
      .put('posts/' + p.id, { web_metadata: metadata })
      .expect(403);
  });

  it('keeps revoked sections out of the stored deletion snapshot, even before dispatch', async () => {
    const a = await install();
    const p = await post();
    await subscribe(a);
    await a
      .put('posts/' + p.id, { web_metadata: metadata, code_injection: { scripts: [asset] } })
      .expect(200);
    await apps.change(a.id, { ...approval, injection: false });
    await server.adminAgent.delete('posts/' + p.id + '/').expectStatus(204);
    const row = await db('probe_deletions').where({ post_id: p.id }).first();
    assert(!row.snapshot.includes(asset.src));
    assert.deepEqual((await pending(db, a.id))[0].deletion, {
      reason: 'deleted',
      metafields: {},
      web_metadata: metadata,
    });
  });

  it('batches reads and keeps complete escaped payloads across a bulk delete', async () => {
    const a = await install();
    await subscribe(a);
    await a.define('posts', { key: 'payload', type: 'long_text' }).expect(200);
    const attrs = Object.fromEntries(
      Array.from({ length: 12 }, (_, i) => ['data-item-' + i, '"'.repeat(250)]),
    );
    const scripts = Array.from({ length: 5 }, (_, i) => ({
      ...asset,
      src: asset.src + '?v=' + i,
      attributes: attrs,
    }));
    const data = { metafields: { payload: 'a'.repeat(65522) }, code_injection: { scripts } };
    const posts = [];
    for (let i = 0; i < 6; i += 1) {
      const p = await post();
      posts.push(p);
      await a.put('posts/' + p.id, data).expect(200);
    }
    const queries: string[] = [];
    const count = ({ sql }: { sql: string }) => {
      if (/^select/i.test(sql) && sql.includes('probe_')) {
        queries.push(sql);
      }
    };
    db.on('query', count);
    try {
      const included = await includeApps(db, { kind: 'backend', installation: a.id }, posts, true);
      assert.equal(queries.length, 2);
      for (const row of included) {
        assert.deepEqual(row.apps[a.app], data);
      }
    } finally {
      db.removeListener('query', count);
    }
    const ids = posts.map((p) => p.id);
    const filter = encodeURIComponent("id:['" + ids.join("','") + "']");
    await server.adminAgent.delete('posts/?filter=' + filter).expectStatus(200);
    const queued = await db('probe_deletions')
      .whereIn('post_id', ids)
      .select('snapshot', db.raw('OCTET_LENGTH(snapshot) as bytes'));
    assert.equal(queued.length, 6);
    for (const row of queued) {
      assert.deepEqual(JSON.parse(row.snapshot), { reason: 'deleted', ...data });
      assert(row.bytes > 64 * 1024 && row.bytes < 100 * 1024, String(row.bytes));
    }
    const messages = await pending(db, a.id);
    assert.deepEqual(messages.map((m) => m.id).sort(), ids.sort());
    for (const message of messages) {
      assert.deepEqual(message.deletion, { reason: 'deleted', ...data });
    }
    await apps.change(a.id, none);
    await apps.change(a.id, approval);
    assert.deepEqual(await pending(db, a.id), []);
  });

  it('scopes delayed permanent cleanup to the retired installation', async () => {
    const a = await install();
    const p = await post();
    await a.put('posts/' + p.id, { web_metadata: metadata }).expect(200);
    await assert.rejects(apps.purgeRetired(a.id), /STILL_INSTALLED/);
    await apps.uninstall(a.id);
    const b = await install({ app: a.app });
    await apps.purgeRetired(a.id);
    assert.deepEqual((await b.get('posts/' + p.id)).body.web_metadata, metadata);
    await apps.uninstall(b.id);
    await apps.purgeRetired(b.id);
    const c = await install({ app: a.app });
    assert.deepEqual((await c.get('posts/' + p.id)).body, { metafields: {} });
  });

  it('takes the final committed link when deletion already has an older read snapshot', async () => {
    const a = await install();
    const p = await post();
    await subscribe(a);
    await a.put('posts/' + p.id, { web_metadata: { links: [] } }).expect(200);
    const writer = await db.transaction();
    let deleting: Promise<unknown>;
    let waited = false;
    try {
      await models.Post.lockForUpdate([p.id], { transacting: writer });
      const g = unpack(await grants(writer).where('p.installation', a.id).forUpdate().first());
      await write(
        writer,
        g,
        { resource: 'posts', id: p.id },
        { web_metadata: metadata },
        undefined,
      );
      deleting = db.transaction(async (trx) => {
        await trx('probe_posts_values').where({ post_id: p.id }).first();
        return await models.Post.destroy({ id: p.id, transacting: trx, context: { user: owner } });
      });
      const until = Date.now() + 3000;
      while (Date.now() < until) {
        if (await transactionsWaitingOn(db, 'posts', p.id)) {
          waited = true;
          break;
        }
        await new Promise((resolve) => {
          setTimeout(resolve, 10);
        });
      }
      await writer.commit();
    } catch (error) {
      await writer.rollback();
      throw error;
    }
    await deleting;
    assert(waited);
    assert.deepEqual((await pending(db, a.id))[0].deletion.web_metadata, metadata);
  });

  it('keeps authorised deletions and discards only snapshots with revoked sections', async () => {
    const a = await install();
    await subscribe(a);
    const link = await post();
    const widget = await post();
    await a.put('posts/' + link.id, { web_metadata: metadata }).expect(200);
    await a
      .put('posts/' + widget.id, { web_metadata: metadata, code_injection: { scripts: [asset] } })
      .expect(200);
    for (const p of [link, widget]) {
      await server.adminAgent.delete('posts/' + p.id + '/').expectStatus(204);
    }
    await apps.change(a.id, { ...approval, injection: false });
    await apps.change(a.id, approval);
    assert.deepEqual(await pending(db, a.id), [
      {
        id: link.id,
        topic: 'post.deleted',
        deletion: { reason: 'deleted', metafields: {}, web_metadata: metadata },
      },
    ]);
  });

  it('replaces subscription identities and invalidates their validator across suspension', async () => {
    const a = await install();
    const before = await subscribe(a);
    await apps.change(a.id, approval, 'suspended');
    await apps.change(a.id, approval);
    const after = await a.get('subscriptions').expect(200);
    assert.notEqual(after.body.events[0].id, before.body.events[0].id);
    assert.equal(after.body.events[0].event, 'post.deleted');
    await a.put('subscriptions', { events: [] }).set('If-Match', before.headers.etag).expect(412);
  });

  it('distinguishes a frame validator from a backend validator even for identical data', async () => {
    const a = await install();
    await a.define('site', { ...text('label'), access: { client: 'read' } }).expect(200);
    const frame = await a.frame();
    const visible = await frame.get('site').expect(200);
    const full = await a.get('site').expect(200);
    assert.deepEqual(visible.body, full.body);
    assert(visible.headers.etag);
    await a
      .put('site', { metafields: { label: 'new' } })
      .set('If-Match', visible.headers.etag)
      .expect(412);
    await a
      .put('site', { metafields: { label: 'new' } })
      .set('If-Match', full.headers.etag)
      .expect(200);
  });
  it('keeps the publisher head and foot when loading app output fails', async () => {
    const p = await post(true);
    const a = await install();
    await a.put('site', { code_injection: { scripts: [asset] } }).expect(200);
    const before = await server.frontendAgent.get('/' + p.slug + '/').expect(200);
    assert(before.text.includes(asset.src));
    await db('probe_policy').where({ installation: a.id }).update({ approval: '{' });
    try {
      const after = await server.frontendAgent.get('/' + p.slug + '/').expect(200);
      const $ = load(after.text);
      assert($('head link[rel="canonical"]').length);
      assert(!after.text.includes(asset.src));
      const original = load(before.text);
      original('script[src="' + asset.src + '"]').remove();
      assert.deepEqual(
        $('body script')
          .map((_i, s) => $(s).attr('src'))
          .get(),
        original('body script')
          .map((_i, s) => original(s).attr('src'))
          .get(),
      );
    } finally {
      await db('probe_policy')
        .where({ installation: a.id })
        .update({ approval: JSON.stringify(approval) });
    }
  });

  it('records a gap on corrupt stored values without blocking a bulk delete or other recipients', async () => {
    const a = await install();
    const b = await install();
    await subscribe(a);
    await subscribe(b);
    await a.define('posts', { key: 'flag', type: 'boolean' }).expect(200);
    const ids = [];
    for (const [key, raw] of [
      ['flag', '{'],
      ['$output', '{'],
      ['$output', '[]'],
      ['$output', '{"unknown":{}}'],
      ['$output', '{"web_metadata":null}'],
      ['', ''],
    ]) {
      const { id } = await post();
      ids.push(id);
      await a
        .put('posts/' + id, { metafields: { flag: true }, web_metadata: metadata })
        .expect(200);
      if (key) {
        await db('probe_posts_values')
          .where({ post_id: id, field_key: key, namespace: a.app })
          .update({ value_text: raw });
      }
    }
    const filter = encodeURIComponent("id:['" + ids.join("','") + "']");
    await server.adminAgent.delete('posts/?filter=' + filter).expectStatus(200);
    // Check capture before dispatch gets a chance to quarantine a bad row.
    const gaps = await db('probe_deletions').whereIn('post_id', ids).whereNull('snapshot');
    assert.equal(gaps.length, ids.length - 1);
    assert.deepEqual(
      (await pending(db, a.id)).map((m) => m.id),
      [ids.at(-1)],
    );
    assert.equal((await pending(db, b.id)).length, ids.length);
  });

  it('isolates bad stored values across direct reads, backfills and delivery', async () => {
    const a = await install();
    const p = await post();
    const otherPost = await post();
    const path = 'posts/' + p.id;
    await a.define('posts', text('label'), { key: 'flag', type: 'boolean' }).expect(200);
    await a
      .put(path, { metafields: { label: 'keep', flag: true }, web_metadata: metadata })
      .expect(200);
    await a.put('posts/' + otherPost.id, { web_metadata: metadata }).expect(200);
    await db('probe_posts_values')
      .where({ namespace: a.app, post_id: p.id })
      .whereIn('field_key', ['flag', '$output'])
      .update({ value_text: '{' });
    const direct = await a.get(path).expect(200, { metafields: { label: 'keep' } });
    const rows = await includeApps(
      db,
      { kind: 'backend', installation: a.id },
      [p, otherPost],
      true,
    );
    assert.deepEqual(rows[0].apps[a.app], direct.body);
    assert.deepEqual(rows[1].apps[a.app]?.web_metadata, metadata);
    await a
      .put(path, { metafields: { flag: false } })
      .expect(200, { metafields: { label: 'keep', flag: false } });
    await a.put(path, { web_metadata: metadata }).expect(409, { code: 'UNREADABLE_OUTPUT' });
    await subscribe(a);
    await server.adminAgent.delete('posts/' + otherPost.id + '/').expectStatus(204);
    await db('probe_deletions').where({ post_id: otherPost.id }).update({ snapshot: '{' });
    await apps.change(a.id, { ...approval, injection: false });
    const healthy = await post();
    await server.adminAgent.delete('posts/' + healthy.id + '/').expectStatus(204);
    assert.deepEqual(
      (await pending(db, a.id)).map((m) => m.id),
      [healthy.id],
    );
    assert.equal(
      (await db('probe_deletions').where({ post_id: otherPost.id }).first()).snapshot,
      null,
    );
  });
});
