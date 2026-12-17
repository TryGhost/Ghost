import { createHash, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { importJWK, jwtVerify, SignJWT } from 'jose';
import type { TestKey } from '../app-identity';

export const site = 'https://site.example';
export const origin = 'https://podcast.example.com';
export const destination = origin + '/ghost';
export const subscriptions = site + '/subscriptions';

export type Purpose = 'install' | 'event' | 'uninstall' | 'read' | 'replace';
export type Message = {
  installation: string;
  id?: string;
  event?: string;
  occurred_at?: string;
  object?: { type: string; id: string; updated_at: string | null };
  deletion?: {
    reason: 'deleted' | 'converted';
    metafields?: Record<string, unknown>;
    incomplete?: true;
  };
  events?: { event: string }[];
  revision?: number;
};
type Endpoint = (purpose: Purpose, message: Message, attempt: string) => Promise<Response>;

const digest = (body: string) => createHash('sha256').update(body).digest('base64url');

export async function sign(
  key: TestKey,
  issuer: string,
  audience: string,
  purpose: Purpose,
  message: Message,
) {
  const body = JSON.stringify(message);
  const token = await new SignJWT({ digest: digest(body) })
    .setProtectedHeader({ alg: 'EdDSA', typ: 'ghost-' + purpose })
    .setIssuer(issuer)
    .setAudience(audience)
    .setSubject(message.installation)
    .setIssuedAt()
    .setExpirationTime('60s')
    .setJti(randomUUID())
    .sign(key.privateKey);
  return { body, token };
}

// The loopback server substitutes pinned fixture keys and addresses for discovery and HTTPS.
// The two directions have different keys, purposes and audiences.
export async function listen(appKey: TestKey, siteKey: TestKey, app: Endpoint, api: Endpoint) {
  const seen = new Set<string>();
  const server = createServer(async (req, res) => {
    const toApp = req.url === '/ghost';
    const purpose = String(req.headers['x-purpose']) as Purpose;
    const allowed = toApp ? ['install', 'event', 'uninstall'] : ['read', 'replace'];
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(chunk);
    }
    const body = Buffer.concat(chunks).toString();
    let message: Message;
    let attempt: string;
    try {
      if (!allowed.includes(purpose) || (!toApp && req.url !== '/subscriptions')) {
        throw new Error('Wrong endpoint');
      }
      const key = await importJWK((toApp ? siteKey : appKey).publicJwk, 'EdDSA');
      const { payload } = await jwtVerify(String(req.headers.authorization).slice(7), key, {
        typ: 'ghost-' + purpose,
        algorithms: ['EdDSA'],
        issuer: toApp ? site : origin,
        audience: toApp ? destination : subscriptions,
        maxTokenAge: '60s',
        requiredClaims: ['exp', 'sub', 'jti'],
      });
      message = JSON.parse(body);
      if (
        !payload.jti ||
        seen.has(payload.jti) ||
        payload.sub !== message.installation ||
        payload.digest !== digest(body)
      ) {
        throw new Error('Replay or altered message');
      }
      attempt = payload.jti;
      seen.add(attempt);
    } catch {
      res.writeHead(401).end();
      return;
    }
    try {
      const response = await (toApp ? app : api)(purpose, message, attempt);
      res
        .writeHead(response.status, Object.fromEntries(response.headers))
        .end(await response.text());
    } catch (error) {
      res.writeHead(500).end(String(error));
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Missing local address');
  }
  const port = address.port;
  async function send(
    url: string,
    purpose: Purpose,
    { token, body }: { token: string; body: string },
  ) {
    if (url !== destination && url !== subscriptions) {
      throw new Error('Unexpected destination');
    }
    return fetch('http://127.0.0.1:' + port + new URL(url).pathname, {
      method: 'POST',
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
      headers: {
        authorization: 'Bearer ' + token,
        'x-purpose': purpose,
        'content-type': 'application/json',
      },
    });
  }
  return {
    send,
    prepare: async (url: string, purpose: Purpose, message: Message) => {
      const signed = await sign(siteKey, site, url, purpose, message);
      return () => send(url, purpose, signed);
    },
    notify: async (url: string, purpose: Purpose, message: Message) =>
      send(url, purpose, await sign(siteKey, site, url, purpose, message)),
    request: async (purpose: 'read' | 'replace', message: Message) =>
      send(subscriptions, purpose, await sign(appKey, origin, subscriptions, purpose, message)),
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}

export type Wire = Awaited<ReturnType<typeof listen>>;
