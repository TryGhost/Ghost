import { type IncomingHttpHeaders, createServer, get } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { EMBED_RENDERER_HOSTNAME, embedRendererMiddleware, ghostPicker } from './vite-front-door';

describe('ghostPicker', () => {
  it('takes turns without an X-Ghost-Target header', () => {
    const pick = ghostPicker();
    expect([pick(), pick(), pick()]).toEqual([1, 2, 1]);
  });

  it('sends a request to the Ghost its header names, without moving the turn on', () => {
    const pick = ghostPicker();
    expect([pick(), pick('2'), pick('2'), pick('1'), pick()]).toEqual([1, 2, 2, 1, 2]);
  });

  it('accepts no other header value', () => {
    const pick = ghostPicker();
    for (const target of ['3', '', 'ghost-1', ['1', '2']]) {
      expect(pick(target)).toBeUndefined();
    }
  });
});

describe('embedRendererMiddleware', () => {
  async function request(host: string, url: string) {
    const server = createServer((req, res) => {
      embedRendererMiddleware()(req, res, () => {
        res.statusCode = 299;
        res.end('passed on');
      });
    });
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', resolve);
    });
    const { port } = server.address() as AddressInfo;
    try {
      // fetch() can't set Host
      return await new Promise<{ status: number; headers: IncomingHttpHeaders; body: string }>(
        (resolve, reject) => {
          get({ host: '127.0.0.1', port, path: url, headers: { host } }, (res) => {
            let body = '';
            res.setEncoding('utf8');
            res.on('data', (chunk: string) => (body += chunk));
            res.on('end', () =>
              resolve({ status: res.statusCode ?? 0, headers: res.headers, body }),
            );
          }).on('error', reject);
        },
      );
    } finally {
      server.close();
    }
  }

  it.each(['v1.html', 'v2.html', 'v2.html?x=1'])(
    "serves the renderer's %s on its own hostname",
    async (file) => {
      const response = await request(`${EMBED_RENDERER_HOSTNAME}:2368`, `/${file}`);
      expect(response.status).toBe(200);
      expect(response.body).toContain('kg-embed-ready');
      expect(response.headers['content-security-policy']).toContain('frame-ancestors');
    },
  );

  it.each(['/', '/ghost/', '/ghost/api/admin/site/', '/v1.html/x', '/vx.html', '/../package.json'])(
    'serves nothing else on that hostname: %s',
    async (url) => {
      expect((await request(EMBED_RENDERER_HOSTNAME, url)).status).toBe(404);
    },
  );

  it('passes on every other hostname', async () => {
    expect((await request('localhost:2368', '/v2.html')).status).toBe(299);
    expect((await request('embed.localhost.example:2368', '/v2.html')).status).toBe(299);
  });
});
