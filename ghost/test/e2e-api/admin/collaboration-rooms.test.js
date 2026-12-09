const assert = require('node:assert/strict');
const http = require('node:http');
const errors = require('@tryghost/errors');
const { COLLABORATION_FORMAT } = require('@tryghost/kg-card-fields');
const {
  agentProvider,
  configUtils,
  fixtureManager,
  mockManager,
} = require('../../utils/e2e-framework');
const { createCollaborationClient, until } = require('../../utils/collaboration-client');
const models = require('../../../core/server/models');

const paragraph = (text) => ({
  children: [
    { detail: 0, format: 0, mode: 'normal', style: '', text, type: 'extended-text', version: 1 },
  ],
  direction: null,
  format: '',
  indent: 0,
  type: 'paragraph',
  version: 1,
});

const bodyOf = (...children) =>
  JSON.stringify({
    root: { children, direction: null, format: '', indent: 0, type: 'root', version: 1 },
  });

const CALLOUT = {
  type: 'callout',
  version: 1,
  calloutText: '<p><span style="white-space: pre-wrap;">Stored callout</span></p>',
  calloutEmoji: '💡',
  backgroundColor: 'blue',
};

const firstParagraphText = (lexical) =>
  JSON.parse(lexical)
    .root.children[0].children.map((child) => child.text)
    .join('');

// The whole path, on a Ghost with a real HTTP listener: a ticket from the Admin
// API, a WebSocket to the endpoint boot put on Ghost's server, and saves through
// the Post model into the database.
describe('Collaboration rooms', function () {
  let agent;
  let ghostServer;
  let endpoint;
  let origin;
  const clients = [];

  beforeAll(async function () {
    ({ adminAgent: agent, ghostServer } = await agentProvider.getAgentsWithFrontend());
    await fixtureManager.init('users');
    await agent.loginAsOwner();
    origin = new URL(configUtils.config.get('url')).origin;
    endpoint = `${origin.replace('http', 'ws')}/ghost/api/admin/collaboration/ws/`;
  });

  afterEach(function () {
    clients.splice(0).forEach((client) => client.leave());
    mockManager.restore();
  });

  afterAll(async function () {
    await ghostServer.stop();
  });

  async function createDraft(lexical = bodyOf(paragraph('Stored paragraph'), CALLOUT)) {
    const { body } = await agent
      .post('posts/')
      .body({ posts: [{ title: 'A draft', status: 'draft', lexical }] })
      .expectStatus(201);
    return body.posts[0];
  }

  async function ticketFor(postId) {
    const { body } = await agent
      .post('collaboration/tickets/')
      .body({ collaboration: [{ post_id: postId, format: COLLABORATION_FORMAT }] })
      .expectStatus(201);
    return body.collaboration[0];
  }

  /** Joins a post's room as the signed-in user, the way Admin does. */
  async function join(postId, { from = origin } = {}) {
    const { room } = await ticketFor(postId);
    const client = createCollaborationClient({
      endpoint,
      room,
      origin: from,
      getToken: async () => (await ticketFor(postId)).ticket,
    });
    clients.push(client);
    await until(() => client.syncedCount > 0);
    return client;
  }

  const saveNow = (postId, options = {}) =>
    agent.post('collaboration/save/').body({ collaboration: [{ post_id: postId, ...options }] });

  async function stored(postId) {
    const post = await models.Post.findOne({ id: postId, status: 'all' }, { require: true });
    return {
      lexical: post.get('lexical'),
      updatedAt: post.get('updated_at'),
      html: post.get('html'),
    };
  }

  /** A bare handshake, answered with the status the server gave it. */
  function handshake(headers) {
    const { hostname, port } = new URL(origin);
    return new Promise((resolve, reject) => {
      const request = http.request({
        host: hostname,
        port,
        path: '/ghost/api/admin/collaboration/ws/',
        headers: {
          Connection: 'Upgrade',
          Upgrade: 'websocket',
          'Sec-WebSocket-Version': '13',
          'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==',
          ...headers,
        },
      });
      request.on('upgrade', (response, socket) => {
        socket.destroy();
        resolve(response.statusCode);
      });
      request.on('response', (response) => {
        response.resume();
        resolve(response.statusCode);
      });
      request.on('error', reject);
      request.end();
    });
  }

  describe('the endpoint on Ghost', function () {
    it('takes handshakes from Admin only, and none while a flag is off', async function () {
      assert.equal(await handshake({ Origin: origin }), 101);
      assert.equal(await handshake({ Origin: 'https://evil.example' }), 403);
      assert.equal(await handshake({}), 403);

      mockManager.mockLabsDisabled('editorCollaboration');
      assert.equal(await handshake({ Origin: origin }), 404);
      mockManager.restore();
      mockManager.mockLabsDisabled('editorCardFields');
      assert.equal(await handshake({ Origin: origin }), 404);
    });

    it('leaves other requests that ask to upgrade to the app', async function () {
      const { hostname, port } = new URL(origin);
      const status = await new Promise((resolve, reject) => {
        const request = http.request({
          host: hostname,
          port,
          path: '/ghost/api/admin/site/',
          headers: { Connection: 'Upgrade', Upgrade: 'websocket' },
        });
        request.on('response', (response) => {
          response.resume();
          resolve(response.statusCode);
        });
        request.on('upgrade', (response, socket) => {
          socket.destroy();
          resolve(`upgraded ${response.statusCode}`);
        });
        request.on('error', reject);
        request.end();
      });
      assert.equal(status, 200);
    });
  });

  describe('a room', function () {
    it('gives a browser the stored post and saves what is typed, in the stored format', async function () {
      const draft = await createDraft();
      const client = await join(draft.id);
      assert.equal(firstParagraphText(JSON.stringify(client.read())), 'Stored paragraph');

      client.type('Typed. ');
      await until(() => firstParagraphText(JSON.stringify(client.read())).startsWith('Typed. '));
      // give the update time to reach the server
      await new Promise((resolve) => {
        setTimeout(resolve, 100);
      });
      const { body } = await saveNow(draft.id).expectStatus(200);

      const post = await stored(draft.id);
      assert.equal(new Date(body.collaboration[0].updated_at).getTime(), post.updatedAt.getTime());
      const saved = JSON.parse(post.lexical);
      assert.equal(firstParagraphText(post.lexical), 'Typed. Stored paragraph');
      assert.equal(saved.root.children[1].type, 'callout');
      assert.match(
        saved.root.children[1].calloutText,
        /^<p[^>]*><span[^>]*>Stored callout<\/span><\/p>$/,
      );
      assert.doesNotMatch(post.lexical, /\$slots/);
      // the model rendered it
      assert.match(post.html, /Typed\. Stored paragraph/);
      assert.match(post.html, /Stored callout/);
      // and the browser was told the version the post now has
      await until(() => client.messages.some((message) => message.type === 'saved'));
      assert.equal(new Date(client.messages.at(-1).updated_at).getTime(), post.updatedAt.getTime());
    });

    it('saves by itself a moment after typing stops', async function () {
      const draft = await createDraft();
      const client = await join(draft.id);
      client.type('Unprompted. ');
      await until(() => client.messages.some((message) => message.type === 'saved'), 8000);
      assert.equal(
        firstParagraphText((await stored(draft.id)).lexical),
        'Unprompted. Stored paragraph',
      );
    }, 15000);

    it('does not rewrite a post that was only opened', async function () {
      const draft = await createDraft();
      const before = await stored(draft.id);
      await join(draft.id);
      await saveNow(draft.id).expectStatus(200);
      assert.deepEqual(await stored(draft.id), before);
    });

    it('keeps going when a title is saved through the API, and its next save is accepted', async function () {
      const draft = await createDraft();
      const client = await join(draft.id);

      // MySQL keeps updated_at to the second, so the version only moves a second later
      await new Promise((resolve) => {
        setTimeout(resolve, 1100);
      });
      const { body } = await agent
        .put(`posts/${draft.id}/`)
        .body({ posts: [{ title: 'A new title', updated_at: draft.updated_at }] })
        .expectStatus(200);
      await until(() => client.messages.some((message) => message.type === 'post-changed'));
      assert.equal(client.messages.at(-1).updated_at, body.posts[0].updated_at);

      client.type('After the title. ');
      await new Promise((resolve) => {
        setTimeout(resolve, 100);
      });
      await saveNow(draft.id).expectStatus(200);
      const post = await stored(draft.id);
      assert.equal(firstParagraphText(post.lexical), 'After the title. Stored paragraph');
      assert.equal(client.closes.length, 0);
    });

    it('ends when the body is saved through the API, and leaves that save alone', async function () {
      const draft = await createDraft();
      const client = await join(draft.id);
      client.type('In the room only. ');

      const fromOutside = bodyOf(paragraph('Written by an integration'));
      await agent
        .put(`posts/${draft.id}/`)
        .body({ posts: [{ lexical: fromOutside, updated_at: draft.updated_at }] })
        .expectStatus(200);

      await until(() => client.closes.some((close) => close.code === 4002));
      assert.deepEqual(
        client.messages.find((message) => message.type === 'room-ended'),
        { type: 'room-ended', reason: 'post-changed-elsewhere' },
      );
      await new Promise((resolve) => {
        setTimeout(resolve, 300);
      });
      assert.equal(
        firstParagraphText((await stored(draft.id)).lexical),
        'Written by an integration',
      );
    });

    it('ends when the post is published', async function () {
      const draft = await createDraft();
      const client = await join(draft.id);
      await agent
        .put(`posts/${draft.id}/`)
        .body({ posts: [{ status: 'published', updated_at: draft.updated_at }] })
        .expectStatus(200);
      await until(() => client.closes.some((close) => close.code === 4002));
      assert.deepEqual(
        client.messages.find((message) => message.type === 'room-ended'),
        { type: 'room-ended', reason: 'post-not-draft' },
      );
      await agent
        .post('collaboration/tickets/')
        .body({ collaboration: [{ post_id: draft.id, format: COLLABORATION_FORMAT }] })
        .expectStatus(409);
    });

    it('has nothing to save for a post nobody is editing together', async function () {
      const draft = await createDraft();
      await saveNow(draft.id).expectStatus(404);
    });
  });

  // The room's save relies on the model refusing a write made from a stale
  // version. The check lives in a package outside this repository, so it is
  // pinned here as the service uses it: an internal caller, `updated_at` in the data.
  describe("the model check a room's save relies on", function () {
    it('refuses a save made from an older version, and leaves the row as it was', async function () {
      const draft = await createDraft();
      const before = await stored(draft.id);
      const stale = new Date(before.updatedAt.getTime() - 10_000);

      await assert.rejects(
        models.Post.edit(
          { lexical: bodyOf(paragraph('From a stale room')), updated_at: stale },
          { id: draft.id, context: { internal: true } },
        ),
        (error) => error instanceof errors.UpdateCollisionError,
      );
      assert.deepEqual(await stored(draft.id), before);
    });

    it('accepts a save made from the current version', async function () {
      const draft = await createDraft();
      const before = await stored(draft.id);
      await models.Post.edit(
        { lexical: bodyOf(paragraph('From the room')), updated_at: before.updatedAt },
        { id: draft.id, context: { internal: true } },
      );
      assert.equal(firstParagraphText((await stored(draft.id)).lexical), 'From the room');
    });
  });
});
