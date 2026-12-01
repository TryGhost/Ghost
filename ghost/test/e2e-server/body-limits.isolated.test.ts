import request from 'supertest';

const { startGhost, fixtureManager, resetRateLimits } = require('../utils/e2e-framework');
const config = require('../../core/shared/config');
const DataGenerator = require('../utils/fixtures/data-generator');

const ADMIN_API = '/ghost/api/admin';
const owner = DataGenerator.Content.users[0];

// Over the 100kb anonymous limit, far under the 50mb authenticated limit
const LARGE = 2 * 1024 * 1024;
const padding = (bytes: number) => 'x'.repeat(bytes);

function lexical(text: string) {
  return JSON.stringify({
    root: {
      children: [
        {
          children: [
            {
              detail: 0,
              format: 0,
              mode: 'normal',
              style: '',
              text,
              type: 'extended-text',
              version: 1,
            },
          ],
          direction: 'ltr',
          format: '',
          indent: 0,
          type: 'paragraph',
          version: 1,
        },
      ],
      direction: 'ltr',
      format: '',
      indent: 0,
      type: 'root',
      version: 1,
    },
  });
}

const largePost = () => ({ posts: [{ title: 'Large', lexical: lexical(padding(LARGE)) }] });

// The e2e agents hand the body to Ghost already parsed, so these need real HTTP
describe('Request body size limits', function () {
  let app: Parameters<typeof request>[0];
  let origin: string;

  beforeAll(async function () {
    app = await startGhost({ backend: true, frontend: true, server: false });
    await fixtureManager.init('users');
    origin = new URL(config.get('url')).origin;
  });

  beforeEach(async function () {
    await resetRateLimits();
  });

  describe('Admin API', function () {
    it('rejects a large body on an anonymous route', async function () {
      await request(app)
        .post(`${ADMIN_API}/session/`)
        .set('Origin', origin)
        .send({ username: owner.email, password: padding(200 * 1024) })
        .expect(413);
    });

    // Parsing first would answer this malformed body with a 400
    it('authenticates before parsing the body', async function () {
      await request(app)
        .post(`${ADMIN_API}/posts/`)
        .set('Origin', origin)
        .set('Content-Type', 'application/json')
        .send('{not json')
        .expect(403);
    });

    it('accepts a large body once authenticated', async function () {
      const agent = request.agent(app);
      await agent
        .post(`${ADMIN_API}/session/`)
        .set('Origin', origin)
        .send({ username: owner.email, password: owner.password })
        .expect(201);

      await agent.post(`${ADMIN_API}/posts/`).set('Origin', origin).send(largePost()).expect(201);
    });

    it('ignores a form-encoded sign-in', async function () {
      const response = await request(app)
        .post(`${ADMIN_API}/session/`)
        .set('Origin', origin)
        .type('form')
        .send({ username: owner.email, password: owner.password });

      expect(response.status).toBe(401);
      expect(response.headers['set-cookie']).toBeUndefined();
    });

    // A clickjacked form can only send form encodings, never JSON
    it('ignores a form-encoded body once authenticated', async function () {
      const agent = request.agent(app);
      await agent
        .post(`${ADMIN_API}/session/`)
        .set('Origin', origin)
        .send({ username: owner.email, password: owner.password })
        .expect(201);

      await agent
        .post(`${ADMIN_API}/notifications/`)
        .set('Origin', origin)
        .type('form')
        .send('notifications[0][type]=info&notifications[0][message]=From a form')
        .expect(400);

      const { body } = await agent
        .get(`${ADMIN_API}/notifications/`)
        .set('Origin', origin)
        .expect(200);
      expect(body.notifications.map((n: { message: string }) => n.message)).not.toContain(
        'From a form',
      );
    });
  });

  describe('Members API', function () {
    it('rejects a large body before identifying the member', async function () {
      await request(app)
        .post('/members/api/feedback/')
        .send({ feedback: [{ post_id: '1', score: 1, padding: padding(200 * 1024) }] })
        .expect(413);
    });
  });
});
