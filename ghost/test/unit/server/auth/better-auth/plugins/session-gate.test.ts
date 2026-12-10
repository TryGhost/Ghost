import assert from 'node:assert/strict';
import { betterAuth } from 'better-auth/minimal';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { createAuthEndpoint, sessionMiddleware } from 'better-auth/api';
import type { BetterAuthPlugin } from 'better-auth';
import { makeSignature } from 'better-auth/crypto';
import { ghostSessionGate } from '../../../../../../core/server/auth/better-auth/plugins/session-gate';
import { staffStatuses } from '../../../../../utils/better-auth-deps';

type Row = Record<string, unknown>;

const PASSWORD = 'correct horse battery staple';
const ORIGIN = 'http://localhost:2368';
const SESSION_COOKIE = 'better-auth.session_token';
// Decodes outside Latin-1, which Headers rejects; and a plain encoded value
const OTHER_COOKIES = 'pref=%F0%9F%98%80; other=a%20b';

// Report what reached the endpoint
const probes = {
  id: 'test-probes',
  endpoints: {
    cookies: createAuthEndpoint('/test/cookies', { method: 'GET' }, async (ctx) =>
      ctx.json({ cookie: ctx.headers?.get('cookie') ?? null }),
    ),
    // A path an unverified session may still use
    deviceCookies: createAuthEndpoint(
      '/device-verification/test-cookies',
      { method: 'GET' },
      async (ctx) => ctx.json({ cookie: ctx.headers?.get('cookie') ?? null }),
    ),
    whoami: createAuthEndpoint(
      '/test/whoami',
      { method: 'GET', use: [sessionMiddleware] },
      async (ctx) => ctx.json({ userId: ctx.context.session.user.id }),
    ),
  },
} satisfies BetterAuthPlugin;

function setup({ verified = true }: { verified?: boolean } = {}) {
  const now = new Date();
  const db: Record<string, Row[]> = {
    user: [
      {
        id: 'staff',
        status: 'active',
        name: 'staff',
        email: 'staff@example.com',
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
      },
    ],
    account: [
      {
        id: 'account-staff',
        userId: 'staff',
        accountId: 'staff',
        providerId: 'credential',
        password: `hashed:${PASSWORD}`,
        createdAt: now,
        updatedAt: now,
      },
    ],
    session: [],
    verification: [],
  };

  const logs: string[] = [];
  const auth = betterAuth({
    baseURL: ORIGIN,
    secret: 'a'.repeat(64),
    database: memoryAdapter(db),
    emailAndPassword: {
      enabled: true,
      password: {
        hash: async (password) => `hashed:${password}`,
        verify: async ({ hash, password }) => hash === `hashed:${password}`,
      },
    },
    user: {
      additionalFields: { status: { type: 'string', required: false, input: false } },
    },
    session: {
      additionalFields: { verified: { type: 'boolean', defaultValue: false, input: false } },
    },
    databaseHooks: {
      session: { create: { before: async () => ({ data: { verified } }) } },
    },
    rateLimit: { enabled: false },
    telemetry: { enabled: false },
    logger: { log: (level, message) => logs.push(`${level}: ${message}`) },
    plugins: [ghostSessionGate({ staffStatuses }), probes],
  });

  async function signIn() {
    const { headers } = await auth.api.signInEmail({
      body: { email: 'staff@example.com', password: PASSWORD },
      returnHeaders: true,
    });
    const session = (headers.get('set-cookie') ?? '').split(';')[0];
    assert.ok(session.startsWith(`${SESSION_COOKIE}=`));
    return session;
  }

  const get = async (path: string, cookie: string) => {
    const response = await auth.handler(
      new Request(`${ORIGIN}/api/auth${path}`, { headers: { cookie } }),
    );
    return { status: response.status, body: await response.json() };
  };

  const signOut = async (cookie: string) => {
    const response = await auth.handler(
      new Request(`${ORIGIN}/api/auth/sign-out`, {
        method: 'POST',
        headers: { cookie, origin: ORIGIN, 'content-type': 'application/json' },
        body: '{}',
      }),
    );
    return response.status;
  };
  const sessionFor = (cookie: string) => auth.api.getSession({ headers: new Headers({ cookie }) });

  return { auth, db, logs, signIn, signOut, sessionFor, get, user: () => db.user[0] };
}

describe('ghostSessionGate', function () {
  it('passes an active, verified session through with the header as sent', async function () {
    const { signIn, get } = setup();
    const cookie = `${OTHER_COOKIES}; ${await signIn()}`;

    assert.deepEqual((await get('/test/cookies', cookie)).body, { cookie });
    assert.deepEqual((await get('/test/whoami', cookie)).body, { userId: 'staff' });
  });

  for (const status of ['inactive', 'locked']) {
    it(`deletes the session of a user who is now ${status}, keeping other cookies as sent`, async function () {
      const { signIn, get, db, user } = setup();
      const session = await signIn();
      user().status = status;

      const reached = await get('/test/cookies', `pref=%F0%9F%98%80; ${session}; other=a%20b`);

      assert.equal(reached.status, 200);
      assert.deepEqual(reached.body, { cookie: OTHER_COOKIES });
      assert.equal(db.session.length, 0);
      assert.equal((await get('/test/whoami', session)).status, 401);
    });
  }

  it("refuses a password change on a suspended user's surviving session", async function () {
    const { auth, signIn, db, user } = setup();
    const headers = new Headers({ cookie: await signIn() });
    user().status = 'inactive';

    await assert.rejects(
      auth.api.changePassword({
        body: { currentPassword: PASSWORD, newPassword: 'a new password' },
        headers,
      }),
      (err: { status?: string }) => err.status === 'UNAUTHORIZED',
    );

    assert.equal(db.account[0].password, `hashed:${PASSWORD}`);
    assert.equal(db.session.length, 0);
  });

  it('makes an unverified session anonymous, but keeps it', async function () {
    const { signIn, get, db } = setup({ verified: false });
    const session = await signIn();

    const reached = await get('/test/cookies', `${OTHER_COOKIES}; ${session}`);

    assert.deepEqual(reached.body, { cookie: OTHER_COOKIES });
    assert.equal((await get('/test/whoami', session)).status, 401);
    assert.equal(db.session.length, 1);
  });

  it('lets an unverified session reach device verification', async function () {
    const { signIn, get } = setup({ verified: false });
    const cookie = `${OTHER_COOKIES}; ${await signIn()}`;

    assert.deepEqual((await get('/device-verification/test-cookies', cookie)).body, { cookie });
  });

  it('deletes an unverified session whose user is suspended, even on device verification', async function () {
    const { signIn, get, db, user } = setup({ verified: false });
    const session = await signIn();
    user().status = 'inactive';

    const reached = await get('/device-verification/test-cookies', `${OTHER_COOKIES}; ${session}`);

    assert.deepEqual(reached.body, { cookie: OTHER_COOKIES });
    assert.equal(db.session.length, 0);
  });

  it('leaves a request without a session cookie alone', async function () {
    const { get } = setup();

    assert.deepEqual((await get('/test/cookies', OTHER_COOKIES)).body, { cookie: OTHER_COOKIES });
  });

  describe('repeated session cookie', function () {
    // A copy another host set on a parent domain: signed under another secret
    const tossed = async (token = 'their-session-token') =>
      `${SESSION_COOKIE}=${encodeURIComponent(`${token}.${await makeSignature(token, 'b'.repeat(64))}`)}`;

    for (const order of ['before', 'after'] as const) {
      it(`keeps the live copy when a tossed one comes ${order} it`, async function () {
        const { signIn, get, logs } = setup();
        const session = await signIn();
        const other = await tossed();
        const pairs = order === 'before' ? [other, session] : [session, other];
        const cookie = `pref=%F0%9F%98%80; ${pairs.join('; ')}; other=a%20b`;

        assert.deepEqual((await get('/test/whoami', cookie)).body, { userId: 'staff' });
        assert.deepEqual((await get('/test/cookies', cookie)).body, {
          cookie: `pref=%F0%9F%98%80; ${session}; other=a%20b`,
        });
        assert.deepEqual(logs, [
          'warn: Request sent 2 session cookies (one valid)',
          'warn: Request sent 2 session cookies (one valid)',
        ]);
      });

      it(`keeps the live copy for auth.api.getSession when a tossed one comes ${order} it`, async function () {
        const { auth, signIn } = setup();
        const session = await signIn();
        const other = await tossed();
        const pairs = order === 'before' ? [other, session] : [session, other];

        const result = await auth.api.getSession({
          headers: new Headers({ cookie: pairs.join('; ') }),
        });

        assert.equal(result?.user.id, 'staff');
      });

      it(`keeps the live copy when a forged one comes ${order} it`, async function () {
        const { signIn, get } = setup();
        const session = await signIn();
        // A real token under a made-up signature
        const token = decodeURIComponent(session.slice(SESSION_COOKIE.length + 1)).split('.')[0];
        const forged = `${SESSION_COOKIE}=${encodeURIComponent(`${token}.${'A'.repeat(43)}=`)}`;
        const pairs = order === 'before' ? [forged, session] : [session, forged];

        assert.deepEqual((await get('/test/whoami', pairs.join('; '))).body, { userId: 'staff' });
      });
      it(`signs out the live copy when a tossed one comes ${order} it`, async function () {
        const { signIn, signOut, sessionFor, db } = setup();
        const session = await signIn();
        const other = await tossed();

        assert.equal(
          await signOut(order === 'before' ? `${other}; ${session}` : `${session}; ${other}`),
          200,
        );

        assert.equal(await sessionFor(session), null);
        assert.equal(db.session.length, 0);
      });
    }

    it('signs out every live copy, and only those', async function () {
      const { signIn, signOut, sessionFor, logs } = setup();
      const [first, second, unrelated] = [await signIn(), await signIn(), await signIn()];

      assert.equal(await signOut(`${first}; ${await tossed()}; ${second}`), 200);

      assert.equal(await sessionFor(first), null);
      assert.equal(await sessionFor(second), null);
      assert.equal((await sessionFor(unrelated))?.user.id, 'staff');
      assert.deepEqual(logs, ['warn: Sign-out sent 3 session cookies (several valid)']);
    });

    it('runs anonymous when two copies are live sessions', async function () {
      const { signIn, get, logs } = setup();
      const cookie = `${await signIn()}; ${OTHER_COOKIES}; ${await signIn()}`;

      assert.equal((await get('/test/whoami', cookie)).status, 401);
      assert.deepEqual((await get('/test/cookies', cookie)).body, { cookie: OTHER_COOKIES });
      assert.ok(logs.includes('warn: Request sent 2 session cookies (several valid)'));
    });

    it('runs anonymous when no copy is a live session', async function () {
      const { get, logs } = setup();
      const cookie = `${await tossed('one')}; ${OTHER_COOKIES}; ${await tossed('two')}`;

      assert.deepEqual((await get('/test/cookies', cookie)).body, { cookie: OTHER_COOKIES });
      assert.deepEqual(logs, ['warn: Request sent 2 session cookies (none valid)']);
    });

    it('still deletes the live copy of a suspended user', async function () {
      const { signIn, get, db, user } = setup();
      const cookie = `${await tossed()}; ${await signIn()}`;
      user().status = 'inactive';

      assert.deepEqual((await get('/test/cookies', cookie)).body, { cookie: '' });
      assert.equal(db.session.length, 0);
    });
  });
});
