import assert from 'node:assert/strict';
import { betterAuth } from 'better-auth/minimal';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import type { BetterAuthPlugin } from 'better-auth';
import { ghostStaleCookies } from '../../../../../../core/server/auth/better-auth/plugins/stale-cookies';

type Row = Record<string, unknown>;

const PASSWORD = 'correct horse battery staple';
const ORIGIN = 'https://admin.example.com';
const STALE = [
  { name: '__Secure-ghost-admin-api-session', path: '/ghost' },
  { name: '__Secure-ghost-admin-device', path: '/ghost' },
];
const STALE_COOKIES = '__Secure-ghost-admin-api-session=old; __Secure-ghost-admin-device=old';
const API_ERROR_HEADERS = Symbol.for('better-call:api-error-headers');

// Ends sign-in with an error after the stale cookies hook, as device verification can
const failsSignIn = {
  id: 'test-fails-sign-in',
  hooks: {
    after: [
      {
        matcher: (ctx) => ctx.path === '/sign-in/email',
        handler: createAuthMiddleware(async () => {
          throw APIError.from('FORBIDDEN', { code: 'TEST', message: 'test' });
        }),
      },
    ],
  },
} satisfies BetterAuthPlugin;

function setup({ failSignIn = false } = {}) {
  const now = new Date();
  const db: Record<string, Row[]> = {
    user: [
      {
        id: 'staff',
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

  return betterAuth({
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
    rateLimit: { enabled: false },
    telemetry: { enabled: false },
    logger: { disabled: true },
    plugins: [ghostStaleCookies(STALE), ...(failSignIn ? [failsSignIn] : [])],
  });
}

const expired = (headers: Headers) =>
  headers
    .getSetCookie()
    .filter((cookie) => cookie.startsWith('__Secure-ghost-admin-') && /Max-Age=0/i.test(cookie));

async function signIn(auth: ReturnType<typeof setup>, cookie: string) {
  const { headers } = await auth.api.signInEmail({
    body: { email: 'staff@example.com', password: PASSWORD },
    headers: new Headers({ cookie }),
    returnHeaders: true,
  });
  return headers;
}

describe('ghostStaleCookies', function () {
  it('expires the stale cookies a sign-in request carries', async function () {
    const cookies = expired(await signIn(setup(), `theme=dark; ${STALE_COOKIES}`));

    assert.equal(cookies.length, 2);
    for (const cookie of cookies) {
      assert.match(cookie, /Path=\/ghost/);
      assert.match(cookie, /Secure/);
    }
  });

  it('expires only the stale cookies the request carries', async function () {
    const cookies = expired(await signIn(setup(), '__Secure-ghost-admin-device=old'));

    assert.equal(cookies.length, 1);
    assert.ok(cookies[0].startsWith('__Secure-ghost-admin-device='));
  });

  it('sends nothing extra without stale cookies', async function () {
    assert.deepEqual(expired(await signIn(setup(), 'theme=dark')), []);
  });

  it('expires the stale cookies on sign-out', async function () {
    const auth = setup();
    const session = (await signIn(auth, 'theme=dark')).getSetCookie()[0].split(';')[0];

    const { headers } = await auth.api.signOut({
      headers: new Headers({ cookie: `${session}; ${STALE_COOKIES}` }),
      returnHeaders: true,
    });

    assert.equal(expired(headers).length, 2);
  });

  it('leaves the stale cookies on requests that change no cookie', async function () {
    const auth = setup();
    const session = (await signIn(auth, 'theme=dark')).getSetCookie()[0].split(';')[0];

    const { headers } = await auth.api.getSession({
      headers: new Headers({ cookie: `${session}; ${STALE_COOKIES}` }),
      returnHeaders: true,
    });

    assert.deepEqual(expired(headers), []);
  });

  it('keeps the expiry on a sign-in a later hook ends with an error', async function () {
    const err = await signIn(setup({ failSignIn: true }), STALE_COOKIES).then(
      () => assert.fail('sign-in should fail'),
      (error: unknown) => error,
    );

    const headers = (err as Record<symbol, unknown>)[API_ERROR_HEADERS];
    assert.ok(headers instanceof Headers);
    assert.equal(expired(headers).length, 2);
  });
});
