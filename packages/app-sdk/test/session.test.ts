import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';

import {
  ARGUMENT_MESSAGES,
  CONNECT_MESSAGE_TYPE,
  type HostExports,
  type StartContext,
} from '@tryghost/app-contracts/bridge';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  FakeAdmin,
  frame,
  freshPage,
  hostExports,
  postToPage,
  settle,
  startContext,
} from './fake-admin.ts';

type Sdk = typeof import('../src/index.ts');

const POST_ID = '5ddc9141c35e7700383b2937';

let sdk: Sdk;
let admin: FakeAdmin | undefined;

beforeEach(async () => {
  freshPage();
  vi.resetModules();
  sdk = await import('../src/index.ts');
  if (!document.head) {
    document.documentElement.prepend(document.createElement('head'));
  }
  document.head.innerHTML = '';
  document.title = 'Podcast';
});

afterEach(async () => {
  admin?.close();
  admin = undefined;
  // Lets the page see its channel close, so the SDK gives back the page's history and links
  // before the next test starts another copy.
  await settle();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function started(
  exports: Partial<HostExports> = hostExports(),
  context: StartContext = startContext(),
) {
  frame();
  admin = new FakeAdmin(exports);
  const connecting = sdk.connect();
  admin.connect();
  await admin.start(context);
  return { admin, ghost: await connecting, host: exports as ReturnType<typeof hostExports> };
}

function circular(): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  body.self = body;
  return body;
}

describe('fetch', () => {
  it('sends the request Admin accepts and rebuilds its response as a Response', async () => {
    const { ghost, host } = await started();

    const response = await ghost.fetch('/posts/', {
      method: 'post',
      headers: { 'X-Thing': 'yes' },
      body: { posts: [{ title: 'Hello' }] },
    });

    expect(host.fetch).toHaveBeenCalledWith({
      path: '/posts/',
      method: 'POST',
      headers: { 'x-thing': 'yes' },
      body: '{"posts":[{"title":"Hello"}]}',
    });
    expect(response).toBeInstanceOf(Response);
    expect(response.status).toBe(200);
    expect(response.statusText).toBe('OK');
    expect(response.headers.get('content-type')).toBe('application/json');
    await expect(response.json()).resolves.toEqual({ posts: [] });
  });

  it('sends a GET with nothing else by default', async () => {
    const { ghost, host } = await started();
    await ghost.fetch('/posts/?limit=5');
    expect(host.fetch).toHaveBeenCalledWith({ path: '/posts/?limit=5', method: 'GET' });
  });

  it('sends text unchanged, and an object or array as JSON, leaving the content type to Admin', async () => {
    const { ghost, host } = await started();
    await ghost.fetch('/posts/', { method: 'PUT', body: '{"posts":[]}' });
    await ghost.fetch('/posts/', { method: 'PUT', body: [1, 2] });
    await ghost.fetch('/posts/', { method: 'DELETE', body: null });

    expect(host.fetch.mock.calls.map(([request]) => request)).toEqual([
      { path: '/posts/', method: 'PUT', body: '{"posts":[]}' },
      { path: '/posts/', method: 'PUT', body: '[1,2]' },
      { path: '/posts/', method: 'DELETE' },
    ]);
  });

  it('builds a body-less Response for statuses that have none', async () => {
    const host = hostExports();
    host.fetch.mockResolvedValue({ status: 204, statusText: 'No Content', headers: {}, body: '' });
    const { ghost } = await started(host);

    const response = await ghost.fetch('/posts/1/', { method: 'DELETE' });
    expect(response.status).toBe(204);
    expect(response.body).toBeNull();
  });

  it('returns error statuses as responses', async () => {
    const host = hostExports();
    host.fetch.mockResolvedValue({
      status: 404,
      statusText: 'Not Found',
      headers: {},
      body: '{"errors":[]}',
    });
    const { ghost } = await started(host);

    const response = await ghost.fetch('/posts/missing/');
    expect(response.ok).toBe(false);
    expect(response.status).toBe(404);
  });

  it.each([
    ['a URL', 'https://site.example/ghost/api/admin/posts/', {}, 'invalid_path'],
    ['a path without a leading slash', 'posts/', {}, 'invalid_path'],
    ['a protocol-relative URL', '//evil.example/posts/', {}, 'invalid_path'],
    ['a path with a backslash', '/\\evil.example/posts/', {}, 'invalid_path'],
    ['a path that is not text', 42 as unknown as string, {}, 'invalid_path'],
    ['an unknown method', '/posts/', { method: 'TRACE' }, 'invalid_argument'],
    ['a body on a GET', '/posts/', { body: 'x' }, 'invalid_argument'],
    ['a method no route allows', '/posts/', { method: 'patch' }, 'invalid_argument'],
    [
      'a binary body',
      '/posts/',
      { method: 'POST', body: new Blob(['x']) as never },
      'invalid_argument',
    ],
    [
      'a body of a class instance',
      '/posts/',
      { method: 'POST', body: new Date() as never },
      'invalid_argument',
    ],
    [
      'a body that is a number',
      '/posts/',
      { method: 'POST', body: 5 as never },
      'invalid_argument',
    ],
    ['an invalid header name', '/posts/', { headers: { 'bad name': 'x' } }, 'invalid_argument'],
    ['options of null', '/posts/', null as never, 'invalid_argument'],
    ['options that are text', '/posts/', 'POST' as never, 'invalid_argument'],
    ['a method that is not text', '/posts/', { method: 1 as never }, 'invalid_argument'],
    [
      'a body that refers to itself',
      '/posts/',
      { method: 'POST', body: circular() },
      'invalid_argument',
    ],
    [
      'a body holding a BigInt',
      '/posts/',
      { method: 'POST', body: { count: 1n } },
      'invalid_argument',
    ],
    [
      'a body whose toJSON answers nothing',
      '/posts/',
      { method: 'POST', body: { toJSON: () => undefined } },
      'invalid_argument',
    ],
    ['a cookie', '/posts/', { headers: { Cookie: 'x' } }, 'invalid_argument'],
    [
      'an Admin marker',
      '/posts/',
      { headers: [['X-Ghost-Version', '6.0']] as HeadersInit },
      'invalid_argument',
    ],
    [
      'a content type, which only Admin sets',
      '/posts/',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-7' },
        body: '{"posts":[{"codeinjection_head":"+ADw-script+AD4-"}]}',
      },
      'invalid_argument',
    ],
  ])('refuses %s without asking Admin', async (_label, path, init, code) => {
    const { ghost, host } = await started();
    const error = await ghost.fetch(path, init).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(sdk.GhostAppError);
    expect(error).toMatchObject({ code });
    expect(host.fetch).not.toHaveBeenCalled();
  });

  it('accepts a body of an object without a prototype', async () => {
    const { ghost, host } = await started();
    const body = Object.assign(Object.create(null) as Record<string, unknown>, { a: 1 });
    await ghost.fetch('/posts/', { method: 'POST', body });
    expect(host.fetch).toHaveBeenCalledWith(expect.objectContaining({ body: '{"a":1}' }));
  });

  it('sends request data created in a same-origin child iframe as JSON', async () => {
    const { ghost, host } = await started();
    const iframe = document.createElement('iframe');
    document.body.append(iframe);
    try {
      const child = iframe.contentWindow as Window & typeof globalThis;
      const body = child.JSON.parse('{"posts":[{"title":"From child frame"}]}') as Record<
        string,
        unknown
      >;
      assert.equal(Object.getPrototypeOf(body), child.Object.prototype);
      assert.notEqual(Object.getPrototypeOf(body), Object.prototype);

      await ghost.fetch('/posts/', { method: 'POST', body });

      assert.deepEqual(host.fetch.mock.calls, [
        [{ path: '/posts/', method: 'POST', body: '{"posts":[{"title":"From child frame"}]}' }],
      ]);
    } finally {
      iframe.remove();
    }
  });

  it.each(['constructor descriptor', 'prototype parent', 'revoked prototype'])(
    'rejects with invalid_argument when the body has an unreadable %s',
    async (unreadable) => {
      const { ghost, host } = await started();
      const failure = new Error('Cannot inspect this prototype');
      let prototype: object;
      if (unreadable === 'revoked prototype') {
        const revocable = Proxy.revocable({}, {});
        revocable.revoke();
        prototype = revocable.proxy;
      } else {
        const fail = () => {
          throw failure;
        };
        prototype = new Proxy(
          {},
          unreadable === 'constructor descriptor'
            ? { getOwnPropertyDescriptor: fail }
            : { getPrototypeOf: fail },
        );
      }
      const body = Object.create(prototype) as Record<string, unknown>;

      const error: unknown = await ghost
        .fetch('/posts/', { method: 'POST', body })
        .catch((e: unknown) => e);

      assert.ok(error instanceof sdk.GhostAppError);
      assert.equal(error.code, 'invalid_argument');
      assert.deepEqual(host.fetch.mock.calls, []);
    },
  );

  it.each([
    ['nothing', undefined],
    ['a status out of range', { status: 101, statusText: '', headers: {}, body: '' }],
    [
      'a status that is not a whole number',
      { status: 200.5, statusText: '', headers: {}, body: '' },
    ],
    ['no headers', { status: 200, statusText: '', headers: null, body: '' }],
    ['a body that is not text', { status: 200, statusText: '', headers: {}, body: 1 }],
    ['no status text', { status: 200, headers: {}, body: '' }],
    ['headers as a list', { status: 200, statusText: '', headers: ['a'], body: '' }],
    [
      'a header name fetch refuses',
      { status: 200, statusText: '', headers: { 'a b': 'x' }, body: '' },
    ],
    ['status text fetch refuses', { status: 200, statusText: 'OK\n', headers: {}, body: '' }],
  ])('rejects an answer of %s', async (_label, answer) => {
    const host = hostExports();
    host.fetch.mockResolvedValue(answer as never);
    const { ghost } = await started(host);
    await expect(ghost.fetch('/posts/')).rejects.toMatchObject({
      code: 'rejected',
      message: "Ghost answered with a response this SDK doesn't understand",
    });
  });
});

describe('a refused argument', () => {
  it('is refused with the same message Admin uses', async () => {
    const { ghost } = await started();
    const refusals: [Promise<unknown>, string][] = [
      [ghost.fetch('posts/'), ARGUMENT_MESSAGES.fetchPath],
      [ghost.fetch('/posts/', { method: 'TRACE' }), ARGUMENT_MESSAGES.fetchMethod],
      [ghost.fetch('/posts/', { body: 'x' }), ARGUMENT_MESSAGES.fetchBody],
      [
        ghost.fetch('/posts/', { headers: { Authorization: 'x' } }),
        // The message Admin gives for the name as the app spelled it.
        ARGUMENT_MESSAGES.reservedHeader('Authorization'),
      ],
      [
        ghost.fetch('/posts/', {
          method: 'POST',
          headers: { 'content-type': 'multipart/form-data' },
          body: '',
        }),
        ARGUMENT_MESSAGES.reservedHeader('content-type'),
      ],
      [ghost.open('/posts' as never), ARGUMENT_MESSAGES.place],
    ];
    for (const [refusal, message] of refusals) {
      await expect(refusal).rejects.toMatchObject({ message });
    }
  });
});

describe('when Admin refuses a call', () => {
  it.each([
    ['blocked', 'Apps can’t use PUT /posts/bulk/'],
    ['invalid_path', 'Expected an Admin API path within the Admin API'],
    ['invalid_argument', 'Expected a method of: GET'],
    ['network_error', 'Couldn’t reach the Admin API: TypeError'],
    ['rejected', 'No: really, no'],
  ])('passes on the code %s from the start of its message', async (code, detail) => {
    const host = hostExports();
    host.fetch.mockRejectedValue(new Error(`${code}: ${detail}`));
    const { ghost } = await started(host);

    const error = await ghost.fetch('/posts/').catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(sdk.GhostAppError);
    expect(error).toMatchObject({ code, message: detail });
    expect(ghost.connected).toBe(true);
  });

  it("rejects with Admin's message when it gives no code", async () => {
    const host = hostExports();
    host.open.mockRejectedValue(new Error('Unknown place'));
    const { ghost } = await started(host);
    await expect(ghost.open({ apps: true })).rejects.toMatchObject({
      code: 'rejected',
      message: 'Unknown place',
    });
  });

  // `not_framed` and `unsupported` are the SDK's own, and `invalid_context` only the page
  // refuses with.
  it.each(['not_framed: Odd', 'unsupported: Odd', 'invalid_context: Odd'])(
    'treats a code Admin does not refuse with as part of the message: %s',
    async (message) => {
      const host = hostExports();
      host.open.mockRejectedValue(new Error(message));
      const { ghost } = await started(host);
      await expect(ghost.open({ apps: true })).rejects.toMatchObject({
        code: 'rejected',
        message,
      });
    },
  );

  it('names the call when Admin gives no message', async () => {
    const host = hostExports();
    host.open.mockRejectedValue('nope');
    const { ghost } = await started(host);
    await expect(ghost.open({ apps: true })).rejects.toMatchObject({
      code: 'rejected',
      message: 'Ghost refused open',
    });
  });

  it('rejects a call missing from the calls Admin listed as unsupported', async () => {
    const { titleChanged, pathChanged, fetch } = hostExports();
    const { ghost } = await started({ titleChanged, pathChanged, fetch });
    await expect(ghost.open({ apps: true })).rejects.toMatchObject({
      code: 'unsupported',
      message: "This site's Ghost doesn't support open yet",
    });
    expect(ghost.connected).toBe(true);
  });

  it('reads no code from an error raised by the channel library', async () => {
    frame();
    const { titleChanged, pathChanged, fetch } = hostExports();
    admin = new FakeAdmin({ titleChanged, pathChanged, fetch });
    const connecting = sdk.connect();
    // Admin lists a call that it turns out not to have.
    postToPage({
      data: {
        type: CONNECT_MESSAGE_TYPE,
        exports: ['titleChanged', 'pathChanged', 'fetch', 'open'],
      },
      ports: [admin.channel.port2],
    });
    await admin.start();
    const ghost = await connecting;

    await expect(ghost.open({ apps: true })).rejects.toMatchObject({
      code: 'rejected',
      message: expect.stringContaining("'open'"),
    });
  });
});

describe('path', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/');
  });

  it('reports the app’s pushState and replaceState to Admin as a push and a replace', async () => {
    const { ghost, host } = await started();
    const entries = window.history.length;

    window.history.pushState({ n: 1 }, '', '/episodes/12');
    window.history.replaceState({ n: 2 }, '', '/episodes/13');
    await settle();

    expect(host.pathChanged.mock.calls).toEqual([
      ['/episodes/12', 'push'],
      ['/episodes/13', 'replace'],
    ]);
    expect(window.history.length).toBe(entries);
    expect(ghost.path.current).toBe('/episodes/13');
  });

  it('reports a click on a link to its own origin as a push before the page loads it', async () => {
    const { host } = await started();
    const link = document.createElement('a');
    link.href = '/episodes/12';
    document.body.append(link);

    link.click();
    link.remove();
    await settle();

    expect(host.pathChanged).toHaveBeenCalledExactlyOnceWith('/episodes/12', 'push');
  });

  it('stores the path Admin answers with when Admin did not follow the move', async () => {
    const host = hostExports();
    host.pathChanged.mockResolvedValue('/inbox');
    const { ghost } = await started(host);

    window.history.pushState(null, '', '/a');
    await vi.waitFor(() => expect(ghost.path.current).toBe('/inbox'));
  });

  it('keeps the latest move when Admin answers an earlier one after it', async () => {
    const host = hostExports();
    let answerFirst = (_path: string) => {};
    host.pathChanged.mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          answerFirst = resolve;
        }),
    );
    const { ghost } = await started(host);

    window.history.pushState(null, '', '/episodes/12');
    window.history.replaceState(null, '', '/episodes/13');
    await settle();
    answerFirst('/episodes/12');
    await settle();

    expect(ghost.path.current).toBe('/episodes/13');
  });

  it('keeps the path Admin moved the page to when an earlier page move is acknowledged', async () => {
    const host = hostExports();
    let reportMove!: () => void;
    let answerMove!: (path: string) => void;
    const reported = new Promise<void>((resolve) => {
      reportMove = resolve;
    });
    const answer = new Promise<string>((resolve) => {
      answerMove = resolve;
    });
    host.pathChanged.mockImplementationOnce(() => {
      reportMove();
      return answer;
    });
    const { admin: fake, ghost } = await started(host);

    window.history.pushState(null, '', '/episodes/12');
    await reported;
    await fake.thread.imports.pathChanged('/episodes/13#top');
    answerMove('/episodes/12');
    // Let the held handler finish, then cross the same port after its response was sent.
    await setImmediate();
    await fake.thread.imports.themeChanged({ mode: 'light', accent_color: '#ff5500' });

    expect(ghost.path.current).toBe('/episodes/13#top');
    expect(window.location.pathname + window.location.hash).toBe('/episodes/13#top');
  });

  it('keeps a pending acknowledgement eligible when Admin sends an invalid path', async () => {
    const host = hostExports();
    let reportMove!: () => void;
    let answerMove!: (path: string) => void;
    const reported = new Promise<void>((resolve) => {
      reportMove = resolve;
    });
    const answer = new Promise<string>((resolve) => {
      answerMove = resolve;
    });
    host.pathChanged.mockImplementationOnce(() => {
      reportMove();
      return answer;
    });
    const { admin: fake, ghost } = await started(host);

    window.history.pushState(null, '', '/a');
    await reported;
    await expect(fake.thread.imports.pathChanged('//elsewhere.example')).rejects.toThrow(
      'invalid_argument',
    );
    answerMove('/accepted');
    await setImmediate();
    await fake.thread.imports.themeChanged({ mode: 'light', accent_color: '#ff5500' });

    expect(ghost.path.current).toBe('/accepted');
  });

  it.each(['popstate', 'onPathChange'] as const)(
    'accepts the acknowledgement of a page move made during Admin’s %s notification',
    async (notification) => {
      const host = hostExports();
      host.pathChanged.mockResolvedValue('/redirect?accepted=1');
      const { admin: fake, ghost } = await started(host);
      const redirect = () => window.history.replaceState(null, '', '/redirect');
      const unsubscribe = notification === 'onPathChange' ? ghost.onPathChange(redirect) : () => {};
      if (notification === 'popstate') {
        window.addEventListener('popstate', redirect, { once: true });
      }
      try {
        await fake.thread.imports.pathChanged('/c#top');
        await setImmediate();
        await fake.thread.imports.themeChanged({ mode: 'light', accent_color: '#ff5500' });

        expect(ghost.path.current).toBe('/redirect?accepted=1');
        expect(window.location.pathname).toBe('/redirect');
      } finally {
        unsubscribe();
        window.removeEventListener('popstate', redirect);
      }
    },
  );

  it('stays where the page is when Admin refuses the move, or answers with something else', async () => {
    const host = hostExports();
    host.pathChanged
      .mockRejectedValueOnce(new Error('Expected a path within the app'))
      .mockResolvedValueOnce(undefined as never);
    const { ghost } = await started(host);

    window.history.pushState(null, '', '/a');
    await settle();
    expect(ghost.path.current).toBe('/a');
    window.history.pushState(null, '', '/b');
    await settle();
    expect(ghost.path.current).toBe('/b');
  });

  it('reports where the page is when it starts somewhere other than Admin’s path', async () => {
    // A form's result, or a redirect from the page's server.
    window.history.replaceState(null, '', '/episodes/12/saved');
    const { ghost, host } = await started(hostExports(), startContext({ path: '/episodes/12' }));
    await settle();

    expect(host.pathChanged).toHaveBeenCalledExactlyOnceWith('/episodes/12/saved', 'replace');
    expect(ghost.path.current).toBe('/episodes/12/saved');
  });

  it('keeps its path for a route that leaves the app once normalised, without asking Admin', async () => {
    const { ghost, host } = await started();

    window.history.pushState(null, '', '/.//evil.example/');
    await settle();

    expect(host.pathChanged).not.toHaveBeenCalled();
    expect(ghost.path.current).toBe('/');
  });

  it('starts on Admin’s path when the page is at a route that leaves the app', async () => {
    window.history.replaceState(null, '', '/.//evil.example/');
    const { ghost, host } = await started(hostExports(), startContext({ path: '/episodes/12' }));
    await settle();

    expect(host.pathChanged).not.toHaveBeenCalled();
    expect(ghost.path.current).toBe('/episodes/12');
  });

  it('reports nothing when it starts on Admin’s path', async () => {
    window.history.replaceState(null, '', '/episodes/12');
    const { host } = await started(hostExports(), startContext({ path: '/episodes/12' }));
    await settle();

    expect(host.pathChanged).not.toHaveBeenCalled();
  });

  it("follows Admin's moves, with popstate for the app's router, and notifies subscribers", async () => {
    const { admin: fake, ghost, host } = await started();
    const seen: string[] = [];
    const unsubscribe = ghost.onPathChange((path) => seen.push(path));
    const popped = vi.fn();
    window.addEventListener('popstate', popped);

    await fake.thread.imports.pathChanged('/episodes/1');
    unsubscribe();
    await fake.thread.imports.pathChanged('/episodes/2');
    window.removeEventListener('popstate', popped);

    expect(seen).toEqual(['/episodes/1']);
    expect(popped).toHaveBeenCalledTimes(2);
    expect(window.location.pathname).toBe('/episodes/2');
    expect(ghost.path.current).toBe('/episodes/2');
    expect(host.pathChanged).not.toHaveBeenCalled();
  });

  it('refuses a path from Admin it cannot read', async () => {
    const { admin: fake } = await started();
    for (const path of ['nope', '//evil.example']) {
      await expect(fake.thread.imports.pathChanged(path)).rejects.toThrow(
        "invalid_argument: Ghost sent a path this SDK doesn't understand",
      );
    }
  });
});

describe('app discovery', () => {
  const app = {
    app_id: 'org.ghost.logbook',
    icon: { name: 'book' },
    name: 'Logbook',
    status: 'suspended',
  } as const;

  it('distinguishes an undisclosed answer from a missing destination', async () => {
    const { ghost } = await started({ canOpen: vi.fn().mockResolvedValue(null) });
    expect(await ghost.canOpen({ app: { id: app.app_id } })).toBeNull();
  });

  it('browses and reads by manifest ID without returning installation details', async () => {
    const { ghost, host } = await started({
      browseApps: vi.fn().mockResolvedValue([{ ...app, id: 'private' }]),
      readApp: vi.fn().mockResolvedValueOnce(app).mockResolvedValueOnce(null),
    });
    const apps = await ghost.apps.browse();
    expect(apps).toEqual([app]);
    expect(Object.isFrozen(apps[0]?.icon)).toBe(true);
    expect(await ghost.apps.read({ id: app.app_id })).toEqual(app);
    expect(host.readApp).toHaveBeenCalledWith(app.app_id);
    expect(await ghost.apps.read({ id: 'org.ghost.hidden' })).toBeNull();
  });

  it('rejects malformed or mismatched results rather than suggesting an install', async () => {
    const { ghost } = await started({
      browseApps: vi.fn().mockResolvedValue([{ ...app, status: 'uninstalled' }]),
      readApp: vi.fn().mockResolvedValue(app),
    });
    await expect(ghost.apps.browse()).rejects.toMatchObject({ code: 'rejected' });
    await expect(ghost.apps.read({ id: 'org.ghost.other' })).rejects.toMatchObject({
      code: 'rejected',
    });
  });

  it('requires each discovery call to be advertised independently', async () => {
    const { ghost } = await started({ browseApps: vi.fn().mockResolvedValue([]) });
    expect(await ghost.apps.browse()).toEqual([]);
    await expect(ghost.apps.read({ id: app.app_id })).rejects.toMatchObject({
      code: 'unsupported',
    });
  });
});

describe('open', () => {
  it('refuses newer places and discovery on an older Admin without sending them', async () => {
    const { ghost, host } = await started({ open: vi.fn() });
    await expect(ghost.open({ app: { id: 'org.ghost.logbook' } })).rejects.toMatchObject({
      code: 'unsupported',
    });
    await expect(
      ghost.open({ install: { manifest_url: 'https://example.org/app' } }),
    ).rejects.toMatchObject({
      code: 'unsupported',
    });
    await expect(ghost.canOpen({ app: { id: 'org.ghost.logbook' } })).rejects.toMatchObject({
      code: 'unsupported',
    });
    expect(host.open).not.toHaveBeenCalled();
  });

  it('can request a review when only the install place is supported', async () => {
    const host = hostExports();
    frame();
    admin = new FakeAdmin(host, ['open.install']);
    const connecting = sdk.connect();
    admin.connect();
    await admin.start(startContext());
    const ghost = await connecting;
    const review = { install: { manifest_url: 'https://example.org/app' } };
    await ghost.open(review);
    expect(host.open).toHaveBeenCalledWith(review);
    await expect(ghost.open({ app: { id: 'org.ghost.logbook' } })).rejects.toMatchObject({
      code: 'unsupported',
    });
  });

  it('checks one app before asking Admin to open the same place', async () => {
    const host = hostExports();
    const place = { app: { id: 'org.ghost.logbook' } };
    host.canOpen.mockResolvedValueOnce(true);
    frame();
    admin = new FakeAdmin(host, ['open.app']);
    const connecting = sdk.connect();
    admin.connect();
    await admin.start(startContext());
    const ghost = await connecting;
    expect(await ghost.canOpen(place)).toBe(true);
    expect(host.canOpen).toHaveBeenCalledWith(place);
    expect(host.open).not.toHaveBeenCalled();
    await ghost.open(place);
    expect(host.open).toHaveBeenCalledWith(place);
  });

  it('rejects a non-boolean answer from Admin instead of treating it as installed', async () => {
    const { ghost } = await started({ canOpen: vi.fn().mockResolvedValue('false') });
    await expect(ghost.canOpen({ app: { id: 'org.ghost.logbook' } })).rejects.toMatchObject({
      code: 'rejected',
    });
  });

  it('asks Admin to open a place', async () => {
    const { ghost, host } = await started();
    await ghost.open({ post: { id: POST_ID } });
    expect(host.open).toHaveBeenCalledWith({ post: { id: POST_ID } });
  });

  it.each([
    ['not an object', '/posts'],
    ['holding a function', { post: { id: () => POST_ID } }],
    ['holding a symbol', { post: { id: Symbol(POST_ID) } }],
  ])('refuses a place %s without asking Admin', async (_label, place) => {
    const { ghost, host } = await started();
    const error = await ghost.open(place as never).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(sdk.GhostAppError);
    expect(error).toMatchObject({ code: 'invalid_argument', message: ARGUMENT_MESSAGES.place });
    expect(host.open).not.toHaveBeenCalled();
  });
});

describe('the Ghost object an app gets', () => {
  it('has only the members its type declares, and nothing from the channel', async () => {
    const { ghost } = await started();
    expect(Object.keys(ghost).sort()).toEqual([
      'apps',
      'canOpen',
      'connected',
      'fetch',
      'onPathChange',
      'onSessionEnd',
      'onThemeChange',
      'open',
      'overlay',
      'path',
      'scopes',
      'session',
      'site',
      'theme',
      'user',
    ]);
    expect(Object.getPrototypeOf(ghost)).toBe(Object.prototype);
    expect(Object.isFrozen(ghost)).toBe(true);
  });
});

describe('the context', () => {
  it('is handed out as frozen copies, so no part of the page can change it for the rest', async () => {
    const { admin: fake, ghost } = await started();
    await fake.thread.imports.themeChanged({ mode: 'dark', accent_color: '#000000' });

    const writes: [object, string][] = [
      [ghost.site, 'title'],
      [ghost.user, 'role'],
      [ghost.session, 'revision'],
      [ghost.scopes, '0'],
      [ghost.theme, 'mode'],
    ];
    for (const [value, key] of writes) {
      expect(Object.isFrozen(value), key).toBe(true);
      expect(() => {
        (value as Record<string, unknown>)[key] = 'changed';
      }, key).toThrow(TypeError);
    }
    expect(ghost.site.title).toBe('Example');
    expect(ghost.session.revision).toBe(3);
    expect(ghost.scopes).toEqual(['post:browse', 'post:edit']);
  });
});

describe('safe area', () => {
  const insets = () =>
    ['top', 'right', 'bottom', 'left'].map((edge) =>
      document.documentElement.style.getPropertyValue(`--ghost-safe-area-inset-${edge}`),
    );

  beforeEach(() => {
    document.documentElement.removeAttribute('style');
  });

  it("sets Admin's safe area as CSS variables on the page's root before the app starts", async () => {
    frame();
    admin = new FakeAdmin(hostExports());
    let atStart: string[] = [];
    const connecting = sdk.connect().then((ghost) => {
      atStart = insets();
      return ghost;
    });
    admin.connect();
    await admin.start(startContext());
    await connecting;

    expect(atStart).toEqual(['0px', '0px', '57px', '285px']);
  });

  it('follows the layout as Admin changes it', async () => {
    const { admin: fake } = await started();

    await fake.thread.imports.layoutChanged({
      safeArea: { top: 0, right: 24, bottom: 57.5, left: 24 },
      overlaySafeArea: { top: 44, right: 32, bottom: 65.5, left: 32 },
    });

    expect(insets()).toEqual(['0px', '24px', '57.5px', '24px']);
  });

  it('refuses a layout it does not understand, keeping the one it has', async () => {
    const { admin: fake } = await started();
    for (const layout of [
      null,
      {},
      { ...startContext().layout, safeArea: { top: 0, right: 0, bottom: -1, left: 0 } },
      { safeArea: startContext().layout.safeArea },
    ]) {
      await expect(fake.thread.imports.layoutChanged(layout as never)).rejects.toThrow(
        "invalid_argument: Ghost sent a layout this SDK doesn't understand",
      );
    }
    expect(insets()).toEqual(['0px', '0px', '57px', '285px']);
  });
});

describe('theme', () => {
  it("follows Admin's theme and notifies subscribers", async () => {
    const { admin: fake, ghost } = await started();
    const seen: string[] = [];
    const unsubscribe = ghost.onThemeChange((theme) => seen.push(theme.mode));

    await fake.thread.imports.themeChanged({ mode: 'dark', accent_color: '#000000' });
    unsubscribe();
    await fake.thread.imports.themeChanged({ mode: 'light', accent_color: '#ffffff' });

    expect(seen).toEqual(['dark']);
    expect(ghost.theme).toEqual({ mode: 'light', accent_color: '#ffffff' });
  });

  it('refuses a theme it does not understand', async () => {
    const { admin: fake } = await started();
    await expect(
      fake.thread.imports.themeChanged({ mode: 'system' as never, accent_color: '#000000' }),
    ).rejects.toThrow("invalid_argument: Ghost sent a theme this SDK doesn't understand");
    await expect(fake.thread.imports.themeChanged(null as never)).rejects.toThrow(
      "invalid_argument: Ghost sent a theme this SDK doesn't understand",
    );
  });

  it('keeps notifying the other subscribers when one throws', async () => {
    const rethrown: unknown[] = [];
    vi.stubGlobal('queueMicrotask', (callback: () => void) => {
      try {
        callback();
      } catch (error) {
        rethrown.push(error);
      }
    });
    const { admin: fake, ghost } = await started();
    const seen: string[] = [];
    const failure = new Error('app bug');
    ghost.onThemeChange(() => {
      throw failure;
    });
    ghost.onThemeChange((theme) => seen.push(theme.mode));

    await fake.thread.imports.themeChanged({ mode: 'dark', accent_color: '#000000' });

    expect(seen).toEqual(['dark']);
    expect(rethrown).toEqual([failure]);
  });
});

describe('title', () => {
  it('reports the title at the start and whenever it changes', async () => {
    const { host } = await started();
    expect(host.titleChanged.mock.calls).toEqual([['Podcast']]);

    document.title = 'Episodes';
    await settle();
    // Replacing the element with one that has the same text is not a change.
    const title = document.createElement('title');
    title.textContent = 'Episodes';
    document.head.replaceChildren(title);
    await settle();
    (document.querySelector('title') as HTMLTitleElement).textContent = '  Episode 12 ';
    await settle();

    expect(host.titleChanged.mock.calls).toEqual([['Podcast'], ['Episodes'], ['Episode 12']]);
  });

  it('reports at most 200 characters, without splitting a character', async () => {
    document.title = `${'a'.repeat(199)}😀 and more`;
    const { host } = await started();
    expect(host.titleChanged).toHaveBeenCalledWith('a'.repeat(199));

    document.title = 'b'.repeat(250);
    await settle();
    expect(host.titleChanged).toHaveBeenLastCalledWith('b'.repeat(200));
  });

  it('drops the characters Admin refuses, rather than the whole title', async () => {
    document.title = '\u200Fפודקאסט\u200F · \u202EEpisodes';
    const { host } = await started();
    expect(host.titleChanged).toHaveBeenCalledWith('פודקאסט · Episodes');
  });

  it('watches a title outside <head>, in a page without one', async () => {
    document.head.remove();
    const title = document.createElement('title');
    title.textContent = 'Headless';
    document.documentElement.prepend(title);
    const { host } = await started();

    title.textContent = 'Still headless';
    await settle();
    expect(host.titleChanged.mock.calls).toEqual([['Headless'], ['Still headless']]);
    title.remove();
  });

  it("leaves Admin's title alone when Admin doesn't support titles", async () => {
    const observe = vi.spyOn(MutationObserver.prototype, 'observe');
    const { fetch, pathChanged, open } = hostExports();
    const { ghost } = await started({ fetch, pathChanged, open });
    expect(observe).not.toHaveBeenCalled();
    expect(ghost.connected).toBe(true);
  });

  it('keeps watching after Admin refuses a title', async () => {
    const host = hostExports();
    host.titleChanged.mockRejectedValueOnce(new Error('invalid_argument: Expected a title'));
    const { ghost } = await started(host);
    document.title = 'Episodes';
    await settle();
    expect(host.titleChanged.mock.calls).toEqual([['Podcast'], ['Episodes']]);
    expect(ghost.connected).toBe(true);
  });

  it('stops watching once the session has ended', async () => {
    const { admin: fake, ghost, host } = await started();
    const ended = new Promise((resolve) => {
      ghost.onSessionEnd(resolve);
    });
    fake.close();
    await ended;

    document.title = 'Episodes';
    await settle();
    expect(host.titleChanged).toHaveBeenCalledTimes(1);
  });
});

describe('the end of the session', () => {
  it('rejects pending and later calls with one session_ended error', async () => {
    const host = hostExports();
    host.fetch.mockReturnValue(new Promise(() => {}));
    const { admin: fake, ghost } = await started(host);
    const ends: unknown[] = [];
    ghost.onSessionEnd((error) => ends.push(error));

    const pendingFetch = ghost.fetch('/posts/').catch((caught: unknown) => caught);
    await settle();
    fake.close();

    const error = await pendingFetch;
    expect(error).toBeInstanceOf(sdk.GhostAppError);
    expect(error).toMatchObject({ code: 'session_ended' });
    expect(ends).toEqual([error]);
    expect(ghost.connected).toBe(false);
    await expect(ghost.open({ apps: true })).rejects.toBe(error);
    // The page has its own history back.
    expect(window.history.pushState).toBe(History.prototype.pushState);
  });

  it.each(['accepted', 'refused'] as const)(
    'does not load a pending link after the session ends and its move is %s',
    async (answer) => {
      const history = await import('../src/history.ts');
      const watchHistory = history.watchHistory;
      const load = vi.fn();
      const watching = vi
        .spyOn(history, 'watchHistory')
        .mockImplementation((moved) => watchHistory(moved, load));
      const host = hostExports();
      let reportMove!: () => void;
      let accept!: (path: string) => void;
      let refuse!: (error: Error) => void;
      const reported = new Promise<void>((resolve) => {
        reportMove = resolve;
      });
      const pending = new Promise<string>((resolve, reject) => {
        accept = resolve;
        refuse = reject;
      });
      host.pathChanged.mockImplementationOnce(() => {
        reportMove();
        return pending;
      });
      const { admin: fake, ghost } = await started(host);
      expect(watching).toHaveBeenCalledOnce();
      const ended = new Promise((resolve) => {
        ghost.onSessionEnd(resolve);
      });
      const link = document.createElement('a');
      link.href = '/a';
      document.body.append(link);
      link.click();
      link.remove();
      await reported;
      fake.close();
      await ended;
      if (answer === 'accepted') {
        accept('/a');
      } else {
        refuse(new Error('The move was refused'));
      }
      await pending.catch(() => {});
      await setImmediate();

      expect(ghost.connected).toBe(false);
      expect(load).not.toHaveBeenCalled();
    },
  );

  it('notifies a subscriber that joins after the session has ended', async () => {
    const { admin: fake, ghost } = await started();
    await new Promise((resolve) => {
      ghost.onSessionEnd(resolve);
      fake.close();
    });

    const late = vi.fn();
    ghost.onSessionEnd(late);
    expect(late).not.toHaveBeenCalled();
    await settle();
    expect(late).toHaveBeenCalledWith(expect.objectContaining({ code: 'session_ended' }));
  });

  it('does not notify a late subscriber that unsubscribes straight away', async () => {
    const { admin: fake, ghost } = await started();
    await new Promise((resolve) => {
      ghost.onSessionEnd(resolve);
      fake.close();
    });

    // As an effect that cleans up and runs again would.
    const left = vi.fn();
    ghost.onSessionEnd(left)();
    const stayed = vi.fn();
    ghost.onSessionEnd(stayed);
    await settle();
    expect(left).not.toHaveBeenCalled();
    expect(stayed).toHaveBeenCalledTimes(1);
  });

  it('does not notify a subscriber that unsubscribed', async () => {
    const { admin: fake, ghost } = await started();
    const left = vi.fn();
    ghost.onSessionEnd(left)();
    await new Promise((resolve) => {
      ghost.onSessionEnd(resolve);
      fake.close();
    });
    expect(left).not.toHaveBeenCalled();
  });

  it('ends when a message cannot be read', async () => {
    const { admin: fake, ghost } = await started();
    // The port is Node's, which wants Node's own Event rather than jsdom's; `emit` makes one.
    (fake.channel.port2 as unknown as { emit(type: string): void }).emit('messageerror');
    expect(ghost.connected).toBe(false);
  });

  it('ends when Admin says the session has ended', async () => {
    const host = hostExports();
    host.fetch.mockRejectedValue(new Error('session_ended: The installation changed'));
    const { ghost } = await started(host);

    await expect(ghost.fetch('/posts/')).rejects.toMatchObject({
      code: 'session_ended',
      message: 'The installation changed',
    });
    expect(ghost.connected).toBe(false);
    await expect(ghost.open({ apps: true })).rejects.toMatchObject({
      message: 'The installation changed',
    });
  });
});
