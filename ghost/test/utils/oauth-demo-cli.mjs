#!/usr/bin/env node
// PROTOTYPE (oauthExternalClients): acts as the Ghost CLI connecting to a site over OAuth.
// Authorization code + PKCE with a loopback redirect (RFC 8252), then a few Admin API calls.
// See clients/admin/src/oauth-consent-prototype/README.md.
//
//   node ghost/test/utils/oauth-demo-cli.mjs --url http://localhost:2368
//   node ghost/test/utils/oauth-demo-cli.mjs --connector --name "Claude (connector)"
//
// --connector acts as a client Ghost doesn't ship, identified by a Client ID Metadata Document:
// it serves its own client.json and exposes it through a cloudflared quick tunnel, since Ghost
// fetches metadata only from public HTTPS hosts. Needs `cloudflared` and internet access.
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { parseArgs } from 'node:util';

const { values: args } = parseArgs({
  options: {
    url: { type: 'string', default: 'http://localhost:2368' },
    // `ghost-cli` (shipped with Ghost), or the HTTPS URL of a client metadata document
    client: { type: 'string', default: 'ghost-cli' },
    scope: { type: 'string', default: 'post:browse post:read tag:browse' },
    // Acts as a connector with its own metadata document, served through a cloudflared tunnel
    connector: { type: 'boolean', default: false },
    name: { type: 'string', default: 'Claude (connector demo)' },
    // Without prompt=consent the provider skips the screen once consent is on record
    'skip-prompt': { type: 'boolean', default: false },
    // Revokes the token at the end
    revoke: { type: 'boolean', default: false },
    'no-open': { type: 'boolean', default: false },
  },
});

const site = args.url.replace(/\/$/, '');
const auth = `${site}/ghost/api/admin/auth`;
const b64url = (buf) => buf.toString('base64url');

async function json(response) {
  const text = await response.text();
  try {
    return JSON.parse(text);
  } catch {
    return { raw: text };
  }
}

/** The connector's Client ID Metadata Document; its URL is its client_id. */
const metadataDocument = (clientId, redirectUri) => ({
  client_id: clientId,
  client_name: args.name,
  redirect_uris: [redirectUri],
  token_endpoint_auth_method: 'none',
  grant_types: ['authorization_code'],
  response_types: ['code'],
  application_type: 'native',
});

/** A cloudflared quick tunnel to the loopback server, and its public HTTPS origin. */
async function openTunnel(port) {
  const tunnel = spawn(
    'cloudflared',
    ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${port}`],
    {
      stdio: ['ignore', 'ignore', 'pipe'],
    },
  );
  process.on('exit', () => tunnel.kill());
  const origin = await new Promise((resolve, reject) => {
    let output = '';
    tunnel.on('error', () =>
      reject(new Error('cloudflared is not installed (brew install cloudflared).')),
    );
    tunnel.stderr.on('data', (chunk) => {
      output += chunk;
      const found = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/.exec(output);
      if (found) {
        resolve(found[0]);
      }
    });
    setTimeout(() => reject(new Error('cloudflared gave no tunnel URL in 30s.')), 30_000);
  });
  return { origin, tunnel };
}

/**
 * Waits until the document answers through the tunnel. A new hostname takes a while to resolve,
 * and asking too early can leave a "not found" answer cached, for Ghost's lookup too.
 */
async function waitUntilReachable(url) {
  await new Promise((resolve) => setTimeout(resolve, 15_000));
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      if ((await fetch(url)).ok) {
        return;
      }
    } catch {
      // Not resolvable yet
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error(`${url} isn't reachable through the tunnel.`);
}

function openBrowser(url) {
  if (args['no-open']) {
    return;
  }
  const command =
    process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'start' : 'xdg-open';
  spawn(command, [url], {
    stdio: 'ignore',
    detached: true,
    shell: process.platform === 'win32',
  }).unref();
}

/**
 * A loopback server on a free port, and the code the provider sends the browser back with. With
 * `document`, it also serves the connector's metadata document at /client.json.
 */
async function listenForCode(state, document) {
  let server;
  const code = new Promise((resolve, reject) => {
    server = createServer((req, res) => {
      const url = new URL(req.url, 'http://127.0.0.1');
      if (url.pathname === '/client.json' && document.current) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(document.current));
        return;
      }
      if (url.pathname !== '/callback') {
        res.writeHead(404).end();
        return;
      }
      const done = (message) => {
        res.writeHead(200, { 'content-type': 'text/html' });
        res.end(
          `<!doctype html><body style="font:16px system-ui;padding:3em">${message}<p>You can close this tab.</p></body>`,
        );
        // Kept open while a tunnel serves the metadata document; Ghost may fetch it again
        if (!document.current) {
          server.close();
        }
      };
      if (url.searchParams.get('state') !== state) {
        done('State mismatch.');
        reject(new Error('State mismatch: the redirect was not for this request.'));
      } else if (url.searchParams.get('error')) {
        done(
          `Not connected: ${url.searchParams.get('error_description') ?? url.searchParams.get('error')}`,
        );
        reject(new Error(`Authorization refused: ${url.searchParams.get('error')}`));
      } else {
        done('Connected to Ghost.');
        resolve(url.searchParams.get('code'));
      }
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { code, port: server.address().port };
}

async function main() {
  const verifier = b64url(randomBytes(32));
  const challenge = b64url(createHash('sha256').update(verifier).digest());
  const state = b64url(randomBytes(16));

  const document = { current: null };
  const { code: codePromise, port } = await listenForCode(state, document);
  const redirectUri = `http://127.0.0.1:${port}/callback`;

  let clientId = args.client;
  if (args.connector) {
    console.log('Opening a cloudflared tunnel for the metadata document…');
    const opened = await openTunnel(port);
    clientId = `${opened.origin}/client.json`;
    document.current = metadataDocument(clientId, redirectUri);
    await waitUntilReachable(clientId);
    console.log(`Serving "${args.name}" at ${clientId}`);
  }

  const authorize = new URL(`${auth}/oauth2/authorize`);
  authorize.search = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: redirectUri,
    scope: args.scope,
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    ...(args['skip-prompt'] ? {} : { prompt: 'consent' }),
  }).toString();

  console.log(`\nOpening your browser to connect to ${site}:\n\n  ${authorize}\n`);
  openBrowser(authorize.toString());

  const code = await codePromise;
  console.log('Got an authorization code; exchanging it for a token…');

  const tokenResponse = await fetch(`${auth}/oauth2/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
      client_id: clientId,
      code_verifier: verifier,
    }),
  });
  const token = await json(tokenResponse);
  if (!tokenResponse.ok) {
    throw new Error(`Token exchange failed (${tokenResponse.status}): ${JSON.stringify(token)}`);
  }
  console.log(
    `Access token ${token.access_token.slice(0, 18)}… for "${token.scope}", expires in ${token.expires_in}s`,
  );

  const headers = { authorization: `Bearer ${token.access_token}`, 'accept-version': 'v6.0' };
  const site_ = await fetch(`${site}/ghost/api/admin/site/`, { headers });
  const siteBody = await json(site_);
  console.log(`\nGET /site/ → ${site_.status}${site_.ok ? `: ${siteBody.site.title}` : ''}`);

  const posts = await fetch(`${site}/ghost/api/admin/posts/?limit=3&fields=title,status`, {
    headers,
  });
  const postsBody = await json(posts);
  console.log(
    `GET /posts/ → ${posts.status}: ${
      posts.ok
        ? postsBody.posts.map((post) => `"${post.title}" (${post.status})`).join(', ') || 'no posts'
        : JSON.stringify(postsBody.errors?.[0]?.code ?? postsBody)
    }`,
  );

  // A scope the demo never asks for, to show refusal
  const members = await fetch(`${site}/ghost/api/admin/members/?limit=1`, { headers });
  const membersBody = await json(members);
  console.log(
    `GET /members/ → ${members.status}${members.ok ? '' : ` (${membersBody.errors?.[0]?.code ?? 'refused'})`}`,
  );

  if (args.revoke) {
    const revoked = await fetch(`${auth}/oauth2/revoke`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token: token.access_token, client_id: clientId }),
    });
    const after = await fetch(`${site}/ghost/api/admin/posts/?limit=1`, { headers });
    console.log(`\nRevoked (${revoked.status}); GET /posts/ now → ${after.status}`);
  } else {
    console.log(
      `\nTry it yourself:\n  curl -H 'Authorization: Bearer ${token.access_token}' ${site}/ghost/api/admin/posts/?limit=1`,
    );
  }
}

main()
  .catch((err) => {
    console.error(`\n${err.message}`);
    process.exitCode = 1;
  })
  .finally(() => process.exit());
