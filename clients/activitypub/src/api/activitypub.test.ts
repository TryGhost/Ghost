import {
  ActivityPubAPI,
  PostType,
  sanitizeInReplyTo,
  supportsBlueskyDomainHandles,
} from './activitypub';
import { describe, expect, test } from 'vitest';

function NotFound() {
  return new Response(null, {
    status: 404,
  });
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function JSONResponse(data: any, contentType = 'application/json', status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': contentType,
    },
  });
}

type Spec = {
  response: Response;
  assert?: (resource: URL, init?: RequestInit) => Promise<void>;
};

function Fetch(specs: Record<string, Spec>) {
  return async function (resource: URL, init?: RequestInit): Promise<Response> {
    const spec = specs[resource.href];
    if (!spec) {
      return NotFound();
    }
    if (spec.assert) {
      await spec.assert(resource, init);
    }
    return spec.response;
  };
}

describe('sanitizeInReplyTo', function () {
  const validAuthor = {
    name: 'Bob',
    handle: '@bob@example.com',
    url: 'https://example.com/@bob',
  };

  test('returns null for missing or null context', function () {
    expect(sanitizeInReplyTo(null)).toBeNull();
    expect(sanitizeInReplyTo(undefined)).toBeNull();
  });

  test('keeps a valid reply context', function () {
    expect(
      sanitizeInReplyTo({
        id: 'https://example.com/notes/1',
        type: PostType.Article,
        author: validAuthor,
      }),
    ).toEqual({
      id: 'https://example.com/notes/1',
      type: PostType.Article,
      author: validAuthor,
    });
  });

  test('defaults a missing type to unknown (null)', function () {
    expect(sanitizeInReplyTo({ id: 'https://example.com/notes/1', author: null })).toEqual({
      id: 'https://example.com/notes/1',
      type: null,
      author: null,
    });
  });

  test('nulls the author when handle is not a string', function () {
    expect(
      sanitizeInReplyTo({
        id: 'https://example.com/notes/1',
        type: PostType.Note,
        author: { ...validAuthor, handle: 123 },
      }),
    ).toEqual({ id: 'https://example.com/notes/1', type: PostType.Note, author: null });
  });

  test('nulls the author when name is not a string', function () {
    expect(
      sanitizeInReplyTo({
        id: 'https://example.com/notes/1',
        type: PostType.Note,
        author: { ...validAuthor, name: { display: 'Bob' } },
      }),
    ).toEqual({ id: 'https://example.com/notes/1', type: PostType.Note, author: null });
  });

  test('discards unusable context without a parent id', function () {
    expect(sanitizeInReplyTo({ author: validAuthor })).toBeNull();
    expect(sanitizeInReplyTo({ id: '', author: validAuthor })).toBeNull();
    expect(sanitizeInReplyTo('https://example.com/notes/1')).toBeNull();
  });
});

describe('ActivityPubAPI', function () {
  describe('domain', function () {
    test('It gets the Social Web domain state', async function () {
      const fakeFetch = Fetch({
        'https://activitypub.api/.ghost/activitypub/v1/domain': {
          async assert(_resource, init) {
            expect(init?.method).toEqual('GET');
          },
          response: JSONResponse({
            domain: null,
            handle: '@index@blog.site.com',
            actorUrl: 'https://blog.site.com/.ghost/activitypub/users/index',
          }),
        },
      });
      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      const result = await api.getDomain();

      expect(result).toEqual({
        domain: null,
        handle: '@index@blog.site.com',
        actorUrl: 'https://blog.site.com/.ghost/activitypub/users/index',
      });
    });

    test('It updates the Social Web domain', async function () {
      const fakeFetch = Fetch({
        'https://activitypub.api/.ghost/activitypub/v1/domain': {
          async assert(_resource, init) {
            expect(init?.method).toEqual('PUT');
            expect(init?.body).toEqual('{"domain":"site.com"}');
          },
          response: JSONResponse({
            domain: 'site.com',
            handle: '@index@site.com',
            actorUrl: 'https://blog.site.com/.ghost/activitypub/users/index',
          }),
        },
      });
      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      const result = await api.updateDomain('site.com');

      expect(result).toEqual({
        domain: 'site.com',
        handle: '@index@site.com',
        actorUrl: 'https://blog.site.com/.ghost/activitypub/users/index',
      });
    });

    test('It validates the Social Web domain without saving it', async function () {
      const fakeFetch = Fetch({
        'https://activitypub.api/.ghost/activitypub/v1/domain/validate': {
          async assert(_resource, init) {
            expect(init?.method).toEqual('POST');
            expect(init?.body).toEqual('{"domain":"site.com"}');
          },
          response: JSONResponse({
            domain: 'site.com',
            handle: '@index@site.com',
            actorUrl: 'https://blog.site.com/.ghost/activitypub/users/index',
          }),
        },
      });
      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      const result = await api.validateDomain('site.com');

      expect(result).toEqual({
        domain: 'site.com',
        handle: '@index@site.com',
        actorUrl: 'https://blog.site.com/.ghost/activitypub/users/index',
      });
    });

    test('It clears the Social Web domain', async function () {
      const fakeFetch = Fetch({
        'https://activitypub.api/.ghost/activitypub/v1/domain': {
          async assert(_resource, init) {
            expect(init?.method).toEqual('PUT');
            expect(init?.body).toEqual('{"domain":null}');
          },
          response: JSONResponse({
            domain: null,
            handle: '@index@blog.site.com',
            actorUrl: 'https://blog.site.com/.ghost/activitypub/users/index',
          }),
        },
      });
      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      const result = await api.updateDomain(null);

      expect(result).toEqual({
        domain: null,
        handle: '@index@blog.site.com',
        actorUrl: 'https://blog.site.com/.ghost/activitypub/users/index',
      });
    });
  });

  describe('getPreferences', function () {
    test('It returns the sensitive media display preference', async function () {
      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        'https://activitypub.api/.ghost/activitypub/v1/preferences': {
          async assert(_resource, init) {
            const headers = new Headers(init?.headers);
            expect(init?.method).toEqual('GET');
            expect(headers.get('Authorization')).toContain('fake-token');
          },
          response: JSONResponse({
            showSensitiveMedia: true,
          }),
        },
      });
      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      await expect(api.getPreferences()).resolves.toEqual({
        showSensitiveMedia: true,
      });
    });

    test('It defaults showSensitiveMedia to false when it is missing', async function () {
      const fakeFetch = Fetch({
        'https://activitypub.api/.ghost/activitypub/v1/preferences': {
          response: JSONResponse({}),
        },
      });
      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      await expect(api.getPreferences()).resolves.toEqual({
        showSensitiveMedia: false,
      });
    });
  });

  describe('updatePreferences', function () {
    test('It saves the sensitive media display preference', async function () {
      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        'https://activitypub.api/.ghost/activitypub/v1/preferences': {
          async assert(_resource, init) {
            const headers = new Headers(init?.headers);
            expect(init?.method).toEqual('PUT');
            expect(headers.get('Authorization')).toContain('fake-token');
            expect(headers.get('Content-Type')).toEqual('application/json');
            expect(init?.body).toEqual(
              JSON.stringify({
                showSensitiveMedia: true,
              }),
            );
          },
          response: JSONResponse({
            showSensitiveMedia: true,
          }),
        },
      });
      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      await expect(api.updatePreferences({ showSensitiveMedia: true })).resolves.toEqual({
        showSensitiveMedia: true,
      });
    });

    test('It can disable the sensitive media display preference', async function () {
      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        'https://activitypub.api/.ghost/activitypub/v1/preferences': {
          async assert(_resource, init) {
            expect(init?.method).toEqual('PUT');
            expect(init?.body).toEqual(
              JSON.stringify({
                showSensitiveMedia: false,
              }),
            );
          },
          response: JSONResponse({
            showSensitiveMedia: false,
          }),
        },
      });
      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      await expect(api.updatePreferences({ showSensitiveMedia: false })).resolves.toEqual({
        showSensitiveMedia: false,
      });
    });

    test('It preserves the submitted preference when the update response has no body', async function () {
      const fakeFetch = Fetch({
        'https://activitypub.api/.ghost/activitypub/v1/preferences': {
          async assert(_resource, init) {
            expect(init?.method).toEqual('PUT');
            expect(init?.body).toEqual(
              JSON.stringify({
                showSensitiveMedia: true,
              }),
            );
          },
          response: new Response(null, { status: 204 }),
        },
      });
      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      await expect(api.updatePreferences({ showSensitiveMedia: true })).resolves.toEqual({
        showSensitiveMedia: true,
      });
    });
  });

  describe('follow', function () {
    test('It passes the token to the follow endpoint', async function () {
      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        'https://activitypub.api/.ghost/activitypub/v1/actions/follow/@user@domain.com': {
          async assert(_resource, init) {
            const headers = new Headers(init?.headers);
            expect(headers.get('Authorization')).toContain('fake-token');
          },
          response: JSONResponse({}),
        },
      });
      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      await api.follow('@user@domain.com');
    });
  });

  describe('note', function () {
    test('It creates a note and returns it', async function () {
      const fakeFetch = Fetch({
        [`https://activitypub.api/.ghost/activitypub/v1/actions/note`]: {
          async assert(_resource, init) {
            expect(init?.method).toEqual('POST');
            expect(init?.body).toEqual('{"content":"Hello, world!"}');
          },
          response: JSONResponse({
            post: {
              id: 'https://example.com/note/abc123',
              content: 'Hello, world!',
            },
          }),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      const result = await api.note('Hello, world!');

      expect(result).toEqual({
        id: 'https://example.com/note/abc123',
        content: 'Hello, world!',
      });
    });

    test('It creates a note with image and returns it', async function () {
      const fakeFetch = Fetch({
        [`https://activitypub.api/.ghost/activitypub/v1/actions/note`]: {
          async assert(_resource, init) {
            expect(init?.method).toEqual('POST');
            expect(init?.body).toEqual(
              '{"content":"Hello, world!","image":{"url":"https://example.com/image.jpg","altText":"Test alt text"}}',
            );
          },
          response: JSONResponse({
            post: {
              id: 'https://example.com/note/abc123',
              content: 'Hello, world!',
              image: 'https://example.com/image.jpg',
            },
          }),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      const result = await api.note('Hello, world!', [
        {
          url: 'https://example.com/image.jpg',
          altText: 'Test alt text',
        },
      ]);

      expect(result).toEqual({
        id: 'https://example.com/note/abc123',
        content: 'Hello, world!',
        image: 'https://example.com/image.jpg',
      });
    });

    test('It sends several images as a list', async function () {
      const fakeFetch = Fetch({
        [`https://activitypub.api/.ghost/activitypub/v1/actions/note`]: {
          async assert(_resource, init) {
            expect(init?.method).toEqual('POST');
            expect(init?.body).toEqual(
              '{"content":"Hello, world!","images":[{"url":"https://example.com/one.jpg","altText":"First"},{"url":"https://example.com/two.jpg"}]}',
            );
          },
          response: JSONResponse({
            post: {
              id: 'https://example.com/note/abc123',
            },
          }),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      await api.note('Hello, world!', [
        { url: 'https://example.com/one.jpg', altText: 'First' },
        { url: 'https://example.com/two.jpg' },
      ]);
    });
  });

  describe('reply', function () {
    test('It creates a reply and returns it', async function () {
      const fakeFetch = Fetch({
        [`https://activitypub.api/.ghost/activitypub/v1/actions/reply/123`]: {
          async assert(_resource, init) {
            expect(init?.method).toEqual('POST');
            expect(init?.body).toEqual('{"content":"Hello, world!"}');
          },
          response: JSONResponse({
            id: 'https://example.com/reply/abc123',
          }),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      const result = await api.reply('123', 'Hello, world!');

      expect(result).toEqual({
        id: 'https://example.com/reply/abc123',
      });
    });

    test('It creates a reply with image and returns it', async function () {
      const fakeFetch = Fetch({
        [`https://activitypub.api/.ghost/activitypub/v1/actions/reply/123`]: {
          async assert(_resource, init) {
            expect(init?.method).toEqual('POST');
            expect(init?.body).toEqual(
              '{"content":"Hello, world!","image":{"url":"https://example.com/image.jpg","altText":"Reply image alt text"}}',
            );
          },
          response: JSONResponse({
            id: 'https://example.com/reply/abc123',
            content: 'Hello, world!',
            inReplyTo: '123',
            image: 'https://example.com/image.jpg',
          }),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      const result = await api.reply('123', 'Hello, world!', [
        {
          url: 'https://example.com/image.jpg',
          altText: 'Reply image alt text',
        },
      ]);

      expect(result).toEqual({
        id: 'https://example.com/reply/abc123',
        content: 'Hello, world!',
        inReplyTo: '123',
        image: 'https://example.com/image.jpg',
      });
    });

    test('It sends several images as a list', async function () {
      const fakeFetch = Fetch({
        [`https://activitypub.api/.ghost/activitypub/v1/actions/reply/123`]: {
          async assert(_resource, init) {
            expect(init?.method).toEqual('POST');
            expect(init?.body).toEqual(
              '{"content":"Hello, world!","images":[{"url":"https://example.com/one.jpg"},{"url":"https://example.com/two.jpg","altText":"Second"}]}',
            );
          },
          response: JSONResponse({
            id: 'https://example.com/reply/abc123',
          }),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      await api.reply('123', 'Hello, world!', [
        { url: 'https://example.com/one.jpg' },
        { url: 'https://example.com/two.jpg', altText: 'Second' },
      ]);
    });
  });

  describe('search', function () {
    test('It returns the results of the search', async function () {
      const handle = '@foo@bar.baz';

      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        [`https://activitypub.api/.ghost/activitypub/v1/actions/search?query=${encodeURIComponent(handle)}`]:
          {
            response: JSONResponse({
              accounts: [
                {
                  handle,
                  name: 'Foo Bar',
                },
              ],
            }),
          },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      const actual = await api.search(handle);
      const expected = {
        accounts: [
          {
            handle,
            name: 'Foo Bar',
          },
        ],
        hashtags: [],
      };

      expect(actual).toEqual(expected);
    });

    test('It returns an empty array when there are no accounts in the response', async function () {
      const handle = '@foo@bar.baz';

      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        [`https://activitypub.api/.ghost/activitypub/v1/actions/search?query=${encodeURIComponent(handle)}`]:
          {
            response: JSONResponse({}),
          },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      const actual = await api.search(handle);
      const expected = {
        accounts: [],
        hashtags: [],
      };

      expect(actual).toEqual(expected);
    });

    test('It returns hashtags when the response includes them', async function () {
      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        'https://activitypub.api/.ghost/activitypub/v1/actions/search?query=foo': {
          response: JSONResponse({
            accounts: [],
            hashtags: [{ name: 'foo' }, { name: 'foobar' }],
          }),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      expect(await api.search('foo')).toEqual({
        accounts: [],
        hashtags: [{ name: 'foo' }, { name: 'foobar' }],
      });
    });

    test('It defaults hashtags to an empty array for servers that do not return them', async function () {
      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        'https://activitypub.api/.ghost/activitypub/v1/actions/search?query=foo': {
          response: JSONResponse({
            accounts: [{ handle: '@foo@bar.baz', name: 'Foo Bar' }],
          }),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      expect(await api.search('foo')).toEqual({
        accounts: [{ handle: '@foo@bar.baz', name: 'Foo Bar' }],
        hashtags: [],
      });
    });

    test('It drops hashtags it does not understand', async function () {
      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        'https://activitypub.api/.ghost/activitypub/v1/actions/search?query=foo': {
          response: JSONResponse({
            accounts: [],
            hashtags: [{ name: 'foo' }, { name: 42 }, 'bar', null, { name: 'foobar', extra: true }],
          }),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      expect((await api.search('foo')).hashtags).toEqual([{ name: 'foo' }, { name: 'foobar' }]);
    });
  });

  describe('getThread', function () {
    test('It returns a thread', async function () {
      const activityId = 'https://example.com/thread/abc123';

      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        [`https://activitypub.api/.ghost/activitypub/v1/thread/${encodeURIComponent(activityId)}`]:
          {
            response: JSONResponse({
              id: activityId,
              name: 'Foo Bar',
            }),
          },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      const actual = await api.getThread(activityId);
      const expected = {
        id: activityId,
        name: 'Foo Bar',
      };

      expect(actual).toEqual(expected);
    });
  });

  describe('getReplies', function () {
    const postApId = 'https://example.com/post/1';
    const repliesUrl = `https://activitypub.api/.ghost/activitypub/v1/replies/${encodeURIComponent(postApId)}`;

    function createApi(url: string) {
      return new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        Fetch({
          'https://auth.api/': {
            response: JSONResponse({ identities: [{ token: 'fake-token' }] }),
          },
          [url]: { response: JSONResponse({ next: null }) },
        }),
      );
    }

    test('It requests the reply chain', async function () {
      const actual = await createApi(repliesUrl).getReplies(postApId);

      expect(actual).toEqual({ next: null });
    });

    test('It requests the reader format', async function () {
      const actual = await createApi(`${repliesUrl}?next=cursor&format=reader`).getReplies(
        postApId,
        'cursor',
        'reader',
      );

      expect(actual).toEqual({ next: null });
    });
  });

  describe('getFeed', function () {
    test('It returns an array of posts', async function () {
      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        [`https://activitypub.api/.ghost/activitypub/v1/feed/notes`]: {
          response: JSONResponse({
            posts: [
              {
                id: 'https://example.com/posts/abc123',
              },
              {
                id: 'https://example.com/posts/def456',
              },
            ],
            next: null,
          }),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      const actual = await api.getFeed();

      expect(actual.posts).toEqual([
        {
          id: 'https://example.com/posts/abc123',
        },
        {
          id: 'https://example.com/posts/def456',
        },
      ]);
    });

    test('It returns next if it is present in the response', async function () {
      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        [`https://activitypub.api/.ghost/activitypub/v1/feed/notes`]: {
          response: JSONResponse({
            posts: [],
            next: 'abc123',
          }),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      const actual = await api.getFeed();
      expect(actual.next).toEqual('abc123');
    });

    test('It includes next in the query when provided', async function () {
      const next = 'abc123';

      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        [`https://activitypub.api/.ghost/activitypub/v1/feed/notes?next=${next}`]: {
          response: JSONResponse({
            posts: [
              {
                id: 'https://example.com/posts/def456',
              },
            ],
            next: null,
          }),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      const actual = await api.getFeed(next);
      const expected = {
        posts: [
          {
            id: 'https://example.com/posts/def456',
          },
        ],
        next: null,
      };

      expect(actual).toEqual(expected);
    });

    test('It returns a default return value when the response is null', async function () {
      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        [`https://activitypub.api/.ghost/activitypub/v1/feed/notes`]: {
          response: JSONResponse(null),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      const actual = await api.getFeed();
      const expected = {
        posts: [],
        next: null,
      };

      expect(actual).toEqual(expected);
    });

    test('It returns a default return value if posts is not present in the response', async function () {
      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        [`https://activitypub.api/.ghost/activitypub/v1/feed/notes`]: {
          response: JSONResponse({}),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      const actual = await api.getFeed();
      const expected = {
        posts: [],
        next: null,
      };

      expect(actual).toEqual(expected);
    });

    test('It returns an empty array of posts if posts in the response is not an array', async function () {
      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        [`https://activitypub.api/.ghost/activitypub/v1/feed/notes`]: {
          response: JSONResponse({
            posts: [],
          }),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      const actual = await api.getFeed();
      expect(actual.posts).toEqual([]);
    });
  });

  describe('getInbox', function () {
    test('It returns an array of posts', async function () {
      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        [`https://activitypub.api/.ghost/activitypub/v1/feed/reader`]: {
          response: JSONResponse({
            posts: [
              {
                id: 'https://example.com/posts/abc123',
              },
              {
                id: 'https://example.com/posts/def456',
              },
            ],
            next: null,
          }),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      const actual = await api.getInbox();

      expect(actual.posts).toEqual([
        {
          id: 'https://example.com/posts/abc123',
        },
        {
          id: 'https://example.com/posts/def456',
        },
      ]);
    });

    test('It returns next if it is present in the response', async function () {
      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        [`https://activitypub.api/.ghost/activitypub/v1/feed/reader`]: {
          response: JSONResponse({
            posts: [],
            next: 'abc123',
          }),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      const actual = await api.getInbox();

      expect(actual.next).toEqual('abc123');
    });

    test('It includes next in the query when provided', async function () {
      const next = 'abc123';

      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        [`https://activitypub.api/.ghost/activitypub/v1/feed/reader?next=${next}`]: {
          response: JSONResponse({
            posts: [
              {
                id: 'https://example.com/posts/def456',
              },
            ],
            next: null,
          }),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      const actual = await api.getInbox(next);
      const expected = {
        posts: [
          {
            id: 'https://example.com/posts/def456',
          },
        ],
        next: null,
      };

      expect(actual).toEqual(expected);
    });

    test('It returns a default return value when the response is null', async function () {
      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        [`https://activitypub.api/.ghost/activitypub/v1/feed/reader`]: {
          response: JSONResponse(null),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      const actual = await api.getInbox();
      const expected = {
        posts: [],
        next: null,
      };

      expect(actual).toEqual(expected);
    });

    test('It returns a default return value if posts is not present in the response', async function () {
      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        [`https://activitypub.api/.ghost/activitypub/v1/feed/reader`]: {
          response: JSONResponse({}),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      const actual = await api.getInbox();
      const expected = {
        posts: [],
        next: null,
      };

      expect(actual).toEqual(expected);
    });

    test('It returns an empty array of posts if posts in the response is not an array', async function () {
      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        [`https://activitypub.api/.ghost/activitypub/v1/feed/reader`]: {
          response: JSONResponse({
            posts: [],
          }),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      const actual = await api.getInbox();

      expect(actual.posts).toEqual([]);
    });
  });

  describe('getHashtagFeed', function () {
    test('It returns an array of posts and the next cursor', async function () {
      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        'https://activitypub.api/.ghost/activitypub/v1/feed/hashtag/ghost': {
          response: JSONResponse({
            posts: [
              {
                id: 'https://example.com/posts/abc123',
              },
            ],
            next: 'cursor-1',
          }),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      expect(await api.getHashtagFeed('ghost')).toEqual({
        posts: [
          {
            id: 'https://example.com/posts/abc123',
          },
        ],
        next: 'cursor-1',
      });
    });

    test('It encodes the hashtag and passes the next cursor', async function () {
      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        'https://activitypub.api/.ghost/activitypub/v1/feed/hashtag/caf%C3%A9?next=cursor-1': {
          response: JSONResponse({
            posts: [],
            next: null,
          }),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      expect(await api.getHashtagFeed('café', 'cursor-1')).toEqual({
        posts: [],
        next: null,
      });
    });

    test('It returns a default return value when the response is null', async function () {
      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        'https://activitypub.api/.ghost/activitypub/v1/feed/hashtag/ghost': {
          response: JSONResponse(null),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      expect(await api.getHashtagFeed('ghost')).toEqual({
        posts: [],
        next: null,
      });
    });
  });

  describe('getPostsByAccount', function () {
    test('It returns an array of posts', async function () {
      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        [`https://activitypub.api/.ghost/activitypub/v1/posts/me`]: {
          response: JSONResponse({
            posts: [
              {
                id: 'https://example.com/posts/abc123',
              },
              {
                id: 'https://example.com/posts/def456',
              },
            ],
            next: null,
          }),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      const actual = await api.getPostsByAccount('me');

      expect(actual.posts).toEqual([
        {
          id: 'https://example.com/posts/abc123',
        },
        {
          id: 'https://example.com/posts/def456',
        },
      ]);
    });

    test('It returns next if it is present in the response', async function () {
      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        [`https://activitypub.api/.ghost/activitypub/v1/posts/me`]: {
          response: JSONResponse({
            posts: [],
            next: 'abc123',
          }),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      const actual = await api.getPostsByAccount('me');

      expect(actual.next).toEqual('abc123');
    });

    test('It includes next in the query when provided', async function () {
      const next = 'abc123';

      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        [`https://activitypub.api/.ghost/activitypub/v1/posts/me?next=${next}`]: {
          response: JSONResponse({
            posts: [
              {
                id: 'https://example.com/posts/def456',
              },
            ],
            next: null,
          }),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      const actual = await api.getPostsByAccount('me', next);
      const expected = {
        posts: [
          {
            id: 'https://example.com/posts/def456',
          },
        ],
        next: null,
      };

      expect(actual).toEqual(expected);
    });

    test('It returns a default return value when the response is null', async function () {
      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        [`https://activitypub.api/.ghost/activitypub/v1/posts/me`]: {
          response: JSONResponse(null),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      const actual = await api.getPostsByAccount('me');
      const expected = {
        posts: [],
        next: null,
      };

      expect(actual).toEqual(expected);
    });

    test('It returns a default return value if posts is not present in the response', async function () {
      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        [`https://activitypub.api/.ghost/activitypub/v1/posts/me`]: {
          response: JSONResponse({}),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      const actual = await api.getPostsByAccount('me');
      const expected = {
        posts: [],
        next: null,
      };

      expect(actual).toEqual(expected);
    });

    test('It returns an empty array of posts if posts in the response is not an array', async function () {
      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        [`https://activitypub.api/.ghost/activitypub/v1/posts/me`]: {
          response: JSONResponse({
            posts: [],
          }),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      const actual = await api.getPostsByAccount('me');

      expect(actual.posts).toEqual([]);
    });

    test('It returns an array of posts for a remote profile', async function () {
      const handle = '@foo@bar.baz';

      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        [`https://activitypub.api/.ghost/activitypub/v1/posts/${handle}`]: {
          response: JSONResponse({
            posts: [
              {
                actor: {
                  id: 'https://example.com/users/bar',
                },
                object: {
                  content: 'Hello, world!',
                },
              },
              {
                actor: {
                  id: 'https://example.com/users/baz',
                },
                object: {
                  content: 'Hello, world again!',
                },
              },
            ],
            next: null,
          }),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      const actual = await api.getPostsByAccount(handle);

      expect(actual.posts).toEqual([
        {
          actor: {
            id: 'https://example.com/users/bar',
          },
          object: {
            content: 'Hello, world!',
          },
        },
        {
          actor: {
            id: 'https://example.com/users/baz',
          },
          object: {
            content: 'Hello, world again!',
          },
        },
      ]);
    });
    test('It returns a default return value when the response is null for remote profile', async function () {
      const handle = '@foo@bar.baz';

      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        [`https://activitypub.api/.ghost/activitypub/v1/posts/${handle}`]: {
          response: JSONResponse(null),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      const actual = await api.getPostsByAccount(handle);
      const expected = {
        posts: [],
        next: null,
      };

      expect(actual).toEqual(expected);
    });
  });

  describe('getPostsLikedByAccount', function () {
    test('It returns an array of posts', async function () {
      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        [`https://activitypub.api/.ghost/activitypub/v1/posts/me/liked`]: {
          response: JSONResponse({
            posts: [
              {
                id: 'https://example.com/posts/abc123',
              },
              {
                id: 'https://example.com/posts/def456',
              },
            ],
            next: null,
          }),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      const actual = await api.getPostsLikedByAccount();

      expect(actual.posts).toEqual([
        {
          id: 'https://example.com/posts/abc123',
        },
        {
          id: 'https://example.com/posts/def456',
        },
      ]);
    });

    test('It returns next if it is present in the response', async function () {
      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        [`https://activitypub.api/.ghost/activitypub/v1/posts/me/liked`]: {
          response: JSONResponse({
            posts: [],
            next: 'abc123',
          }),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      const actual = await api.getPostsLikedByAccount();

      expect(actual.next).toEqual('abc123');
    });

    test('It includes next in the query when provided', async function () {
      const next = 'abc123';

      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        [`https://activitypub.api/.ghost/activitypub/v1/posts/me/liked?next=${next}`]: {
          response: JSONResponse({
            posts: [
              {
                id: 'https://example.com/posts/def456',
              },
            ],
            next: null,
          }),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      const actual = await api.getPostsLikedByAccount(next);
      const expected = {
        posts: [
          {
            id: 'https://example.com/posts/def456',
          },
        ],
        next: null,
      };

      expect(actual).toEqual(expected);
    });

    test('It returns a default return value when the response is null', async function () {
      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        [`https://activitypub.api/.ghost/activitypub/v1/posts/me/liked`]: {
          response: JSONResponse(null),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      const actual = await api.getPostsLikedByAccount();
      const expected = {
        posts: [],
        next: null,
      };

      expect(actual).toEqual(expected);
    });

    test('It returns a default return value if posts is not present in the response', async function () {
      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        [`https://activitypub.api/.ghost/activitypub/v1/posts/me/liked`]: {
          response: JSONResponse({}),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      const actual = await api.getPostsLikedByAccount();
      const expected = {
        posts: [],
        next: null,
      };

      expect(actual).toEqual(expected);
    });

    test('It returns an empty array of posts if posts in the response is not an array', async function () {
      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        [`https://activitypub.api/.ghost/activitypub/v1/posts/me/liked`]: {
          response: JSONResponse({
            posts: [],
          }),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      const actual = await api.getPostsLikedByAccount();

      expect(actual.posts).toEqual([]);
    });
  });

  describe('getNotifications', function () {
    test('It returns an array of notifications', async function () {
      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        [`https://activitypub.api/.ghost/activitypub/v1/notifications`]: {
          response: JSONResponse({
            notifications: [
              {
                id: 'https://example.com/notifications/abc123',
                type: 'like',
                post: {
                  id: 'https://example.com/posts/sensitive',
                  type: 'note',
                  title: null,
                  content: '<p>Sensitive post</p>',
                  url: 'https://example.com/posts/sensitive',
                  sensitive: true,
                  contentWarning: 'Sensitive topic',
                  likeCount: 0,
                  likedByMe: false,
                  repostCount: 0,
                  repostedByMe: false,
                  replyCount: 0,
                  attachments: [],
                },
              },
              {
                id: 'https://example.com/notifications/def456',
                type: 'reply',
              },
            ],
            next: null,
          }),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      const actual = await api.getNotifications();

      expect(actual.notifications).toEqual([
        {
          id: 'https://example.com/notifications/abc123',
          type: 'like',
          post: {
            id: 'https://example.com/posts/sensitive',
            type: 'note',
            title: null,
            content: '<p>Sensitive post</p>',
            url: 'https://example.com/posts/sensitive',
            sensitive: true,
            contentWarning: 'Sensitive topic',
            likeCount: 0,
            likedByMe: false,
            repostCount: 0,
            repostedByMe: false,
            replyCount: 0,
            attachments: [],
          },
        },
        {
          id: 'https://example.com/notifications/def456',
          type: 'reply',
        },
      ]);
    });

    test('It returns next if it is present in the response', async function () {
      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        [`https://activitypub.api/.ghost/activitypub/v1/notifications`]: {
          response: JSONResponse({
            notifications: [],
            next: 'abc123',
          }),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      const actual = await api.getNotifications();

      expect(actual.next).toEqual('abc123');
    });

    test('It includes next in the query when provided', async function () {
      const next = 'abc123';

      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        [`https://activitypub.api/.ghost/activitypub/v1/notifications?next=${next}`]: {
          response: JSONResponse({
            notifications: [
              {
                id: 'https://example.com/notifications/def456',
                type: 'like',
              },
            ],
            next: null,
          }),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      const actual = await api.getNotifications(next);
      const expected = {
        notifications: [
          {
            id: 'https://example.com/notifications/def456',
            type: 'like',
          },
        ],
        next: null,
      };

      expect(actual).toEqual(expected);
    });

    test('It returns a default return value when the response is null', async function () {
      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        [`https://activitypub.api/.ghost/activitypub/v1/notifications`]: {
          response: JSONResponse(null),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      const actual = await api.getNotifications();
      const expected = {
        notifications: [],
        next: null,
      };

      expect(actual).toEqual(expected);
    });

    test('It returns a default return value if posts is not present in the response', async function () {
      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        [`https://activitypub.api/.ghost/activitypub/v1/notifications`]: {
          response: JSONResponse({}),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      const actual = await api.getNotifications();
      const expected = {
        notifications: [],
        next: null,
      };

      expect(actual).toEqual(expected);
    });

    test('It returns an empty array of notifications if notifications in the response is not an array', async function () {
      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        [`https://activitypub.api/.ghost/activitypub/v1/notifications`]: {
          response: JSONResponse({
            notifications: [],
          }),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      const actual = await api.getNotifications();

      expect(actual.notifications).toEqual([]);
    });
  });

  describe('getPost', function () {
    test('It returns a post', async function () {
      const postId = 'https://example.com/posts/abc123';

      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        [`https://activitypub.api/.ghost/activitypub/v1/post/${encodeURIComponent(postId)}`]: {
          response: JSONResponse({
            id: postId,
            title: 'Foo Bar Baz',
          }),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      const actual = await api.getPost(postId);
      const expected = {
        id: postId,
        title: 'Foo Bar Baz',
      };

      expect(actual).toEqual(expected);
    });
  });

  describe('updateAccount', function () {
    test('It updates an account', async function () {
      const data = {
        name: 'Foo Bar Baz',
        username: 'foo-bar-baz',
        bio: 'Just a foo bar baz',
        avatarUrl: 'https://example.com/avatar.png',
        bannerImageUrl: 'https://example.com/banner.png',
      };

      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        [`https://activitypub.api/.ghost/activitypub/v1/account`]: {
          async assert(_resource, init) {
            expect(init?.method).toEqual('PUT');
            expect(init?.body).toEqual(JSON.stringify(data));
          },
          response: JSONResponse({}),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      await api.updateAccount(data);
    });
  });

  describe('getNotificationsCount', function () {
    test('It returns the notifications count', async function () {
      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        [`https://activitypub.api/.ghost/activitypub/v1/notifications/unread/count`]: {
          response: JSONResponse({
            count: 5,
          }),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      const actual = await api.getNotificationsCount();
      const expected = {
        count: 5,
      };

      expect(actual).toEqual(expected);
    });

    test('It returns zero count when the response is null', async function () {
      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        [`https://activitypub.api/.ghost/activitypub/v1/notifications/unread/count`]: {
          response: JSONResponse(null),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      const actual = await api.getNotificationsCount();
      const expected = {
        count: 0,
      };

      expect(actual).toEqual(expected);
    });
  });

  describe('resetNotificationsCount', function () {
    test('It resets the notifications count', async function () {
      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        [`https://activitypub.api/.ghost/activitypub/v1/notifications/unread/reset`]: {
          async assert(_resource, init) {
            expect(init?.method).toEqual('PUT');
          },
          response: JSONResponse({}),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      const result = await api.resetNotificationsCount();
      expect(result).toBe(true);
    });
  });

  describe('accountAliases', function () {
    test('It fetches account aliases', async function () {
      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        [`https://activitypub.api/.ghost/activitypub/v1/aliases`]: {
          response: JSONResponse({
            destination: {
              handle: '@index@example.com',
              apId: 'https://example.com/.ghost/activitypub/users/index',
            },
            aliases: [
              {
                apId: 'https://mastodon.social/users/old',
              },
            ],
          }),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      const result = await api.getAccountAliases();

      expect(result).toEqual({
        destination: {
          handle: '@index@example.com',
          apId: 'https://example.com/.ghost/activitypub/users/index',
        },
        aliases: [
          {
            apId: 'https://mastodon.social/users/old',
          },
        ],
      });
    });

    test('It adds an account alias', async function () {
      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        [`https://activitypub.api/.ghost/activitypub/v1/aliases`]: {
          async assert(_resource, init) {
            expect(init?.method).toEqual('POST');
            expect(init?.body).toEqual('{"sourceHandle":"@old@mastodon.social"}');
          },
          response: JSONResponse({
            destination: {
              handle: '@index@example.com',
              apId: 'https://example.com/.ghost/activitypub/users/index',
            },
            aliases: [
              {
                apId: 'https://mastodon.social/users/old',
              },
            ],
          }),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      const result = await api.addAccountAlias('@old@mastodon.social');

      expect(result.aliases).toEqual([
        {
          apId: 'https://mastodon.social/users/old',
        },
      ]);
    });

    test.each([
      {},
      { targetApId: null },
      { targetApId: null, sent: 'false' },
      { targetApId: 42, sent: false },
      { targetApId: 'invalid-url', sent: false },
      { targetApId: null, targetHandle: 42, sent: false },
      { targetApId: null, sent: true },
    ])('It rejects malformed migration responses for GET and POST: %j', async (response) => {
      const fakeFetch = Fetch({
        'https://auth.api/': { response: JSONResponse({ identities: [{ token: 'fake-token' }] }) },
        'https://activitypub.api/.ghost/activitypub/v1/migration': {
          response: JSONResponse(response),
        },
      });
      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );
      await expect(api.getAccountMigration()).rejects.toThrow();
      await expect(api.moveAccount('@new@elsewhere.example')).rejects.toThrow();
    });

    test('It accepts the empty migration status before a move', async () => {
      const fakeFetch = Fetch({
        'https://auth.api/': { response: JSONResponse({ identities: [{ token: 'fake-token' }] }) },
        'https://activitypub.api/.ghost/activitypub/v1/migration': {
          response: JSONResponse({ targetApId: null, sent: false }),
        },
      });
      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );
      // A service that predates targetHandle leaves it out
      await expect(api.getAccountMigration()).resolves.toEqual({
        targetApId: null,
        targetHandle: null,
        sent: false,
      });
    });

    test('It sends an outbound account migration', async function () {
      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({ identities: [{ token: 'fake-token' }] }),
        },
        'https://activitypub.api/.ghost/activitypub/v1/migration': {
          async assert(_resource, init) {
            expect(init?.method).toEqual('POST');
            expect(init?.body).toEqual('{"targetHandle":"@new@mastodon.social"}');
          },
          response: JSONResponse({
            targetApId: 'https://mastodon.social/users/new',
            targetHandle: '@new@mastodon.social',
            sent: true,
          }),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );
      expect(await api.moveAccount('@new@mastodon.social')).toEqual({
        targetApId: 'https://mastodon.social/users/new',
        targetHandle: '@new@mastodon.social',
        sent: true,
      });
    });

    test('It returns an empty alias response when adding an account alias has no response body', async function () {
      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        [`https://activitypub.api/.ghost/activitypub/v1/aliases`]: {
          response: new Response(null, { status: 204 }),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      const result = await api.addAccountAlias('@old@mastodon.social');

      expect(result).toEqual({
        destination: {
          handle: '',
          apId: '',
        },
        aliases: [],
      });
    });

    test('It removes an account alias', async function () {
      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        [`https://activitypub.api/.ghost/activitypub/v1/aliases`]: {
          async assert(_resource, init) {
            expect(init?.method).toEqual('DELETE');
            expect(init?.body).toEqual('{"actorUri":"https://mastodon.social/users/old"}');
          },
          response: JSONResponse({
            destination: {
              handle: '@index@example.com',
              apId: 'https://example.com/.ghost/activitypub/users/index',
            },
            aliases: [],
          }),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      const result = await api.removeAccountAlias('https://mastodon.social/users/old');

      expect(result.aliases).toEqual([]);
    });

    test('It returns an empty alias response when removing an account alias has no response body', async function () {
      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        [`https://activitypub.api/.ghost/activitypub/v1/aliases`]: {
          response: new Response(null, { status: 204 }),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      const result = await api.removeAccountAlias('https://mastodon.social/users/old');

      expect(result).toEqual({
        destination: {
          handle: '',
          apId: '',
        },
        aliases: [],
      });
    });
  });

  describe('getAccount', function () {
    test('It validates the Bluesky domain handle', async function () {
      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        [`https://activitypub.api/.ghost/activitypub/v1/account/me`]: {
          response: JSONResponse({
            handle: '@index@example.com',
            blueskyDomainHandle: {
              domain: 'example.com',
              status: 'pending_review',
              reason: null,
              automatic: false,
            },
          }),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      const account = await api.getAccount('me');

      expect(account.blueskyDomainHandle).toBeNull();
    });

    test('It keeps a valid Bluesky domain handle', async function () {
      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        [`https://activitypub.api/.ghost/activitypub/v1/account/me`]: {
          response: JSONResponse({
            handle: '@index@example.com',
            blueskyDomainHandle: {
              domain: 'example.com',
              status: 'active',
              reason: null,
              automatic: false,
            },
          }),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      const account = await api.getAccount('me');

      expect(account.blueskyDomainHandle).toEqual({
        domain: 'example.com',
        status: 'active',
        reason: null,
        automatic: false,
      });
    });

    test('It leaves out the Bluesky domain handle for older ActivityPub services', async function () {
      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        [`https://activitypub.api/.ghost/activitypub/v1/account/me`]: {
          response: JSONResponse({
            handle: '@index@example.com',
          }),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      const account = await api.getAccount('me');

      expect('blueskyDomainHandle' in account).toBe(false);
    });
  });

  describe('enableBluesky', function () {
    test('It enables bluesky', async function () {
      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        [`https://activitypub.api/.ghost/activitypub/v2/actions/bluesky/enable`]: {
          async assert(_resource, init) {
            expect(init?.method).toEqual('POST');
          },
          response: JSONResponse(null),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      await api.enableBluesky();
    });
  });

  describe('disableBluesky', function () {
    test('It disables bluesky', async function () {
      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        [`https://activitypub.api/.ghost/activitypub/v2/actions/bluesky/disable`]: {
          async assert(_resource, init) {
            expect(init?.method).toEqual('POST');
          },
          response: JSONResponse(null),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      await api.disableBluesky();
    });
  });

  describe('confirmBlueskyHandle', function () {
    test('It confirms the bluesky handle', async function () {
      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        [`https://activitypub.api/.ghost/activitypub/v2/actions/bluesky/confirm-handle`]: {
          response: JSONResponse({
            handle: 'foo@bar.baz',
          }),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      const result = await api.confirmBlueskyHandle();

      // Older ActivityPub services don't send domainHandle at all
      expect(result).toEqual({ handle: 'foo@bar.baz' });
      expect('domainHandle' in result).toBe(false);
    });

    test('It returns an empty string if the response is null', async function () {
      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        [`https://activitypub.api/.ghost/activitypub/v2/actions/bluesky/confirm-handle`]: {
          response: JSONResponse(null),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      const result = await api.confirmBlueskyHandle();

      expect(result.handle).toBe('');
    });

    test('It returns an empty string if the response does not contain a handle property', async function () {
      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        [`https://activitypub.api/.ghost/activitypub/v2/actions/bluesky/confirm-handle`]: {
          response: JSONResponse({
            foo: 'bar',
          }),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      const result = await api.confirmBlueskyHandle();

      expect(result.handle).toBe('');
    });

    test('It returns an empty string if the response contains an invalid handle property', async function () {
      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        [`https://activitypub.api/.ghost/activitypub/v2/actions/bluesky/confirm-handle`]: {
          response: JSONResponse({
            handle: ['foo@bar.baz'],
          }),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      const result = await api.confirmBlueskyHandle();

      expect(result.handle).toBe('');
    });

    test('It returns the domain handle', async function () {
      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        [`https://activitypub.api/.ghost/activitypub/v2/actions/bluesky/confirm-handle`]: {
          async assert(_resource, init) {
            expect(init?.method).toEqual('POST');
          },
          response: JSONResponse({
            handle: 'index.example.com.ap.brid.gy',
            domainHandle: {
              domain: 'example.com',
              status: 'unavailable',
              reason: 'taken',
              automatic: false,
            },
          }),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      const result = await api.confirmBlueskyHandle();

      expect(result).toEqual({
        handle: 'index.example.com.ap.brid.gy',
        domainHandle: {
          domain: 'example.com',
          status: 'unavailable',
          reason: 'taken',
          automatic: false,
        },
      });
    });

    test('It ignores an invalid domain handle', async function () {
      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        [`https://activitypub.api/.ghost/activitypub/v2/actions/bluesky/confirm-handle`]: {
          async assert(_resource, init) {
            expect(init?.method).toEqual('POST');
          },
          response: JSONResponse({
            handle: 'index.example.com.ap.brid.gy',
            domainHandle: { domain: 'example.com' },
          }),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      const result = await api.confirmBlueskyHandle();

      expect(result).toEqual({
        handle: 'index.example.com.ap.brid.gy',
        domainHandle: null,
      });
    });

    test('It treats a domain handle status it does not know as no domain handle', async function () {
      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        [`https://activitypub.api/.ghost/activitypub/v2/actions/bluesky/confirm-handle`]: {
          response: JSONResponse({
            handle: 'index.example.com.ap.brid.gy',
            domainHandle: {
              domain: 'example.com',
              status: 'pending_review',
              reason: null,
              automatic: false,
            },
          }),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      const result = await api.confirmBlueskyHandle();

      expect(result).toEqual({ handle: 'index.example.com.ap.brid.gy', domainHandle: null });
    });

    test('It treats a domain handle without the automatic flag as not automatic', async function () {
      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        [`https://activitypub.api/.ghost/activitypub/v2/actions/bluesky/confirm-handle`]: {
          response: JSONResponse({
            handle: 'example.com',
            domainHandle: { domain: 'example.com', status: 'active', reason: null },
          }),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      const result = await api.confirmBlueskyHandle();

      expect(result.domainHandle?.automatic).toBe(false);
    });

    test('It ignores a domain handle reason it does not know', async function () {
      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        [`https://activitypub.api/.ghost/activitypub/v2/actions/bluesky/confirm-handle`]: {
          response: JSONResponse({
            handle: 'index.example.com.ap.brid.gy',
            domainHandle: {
              domain: 'example.com',
              status: 'unavailable',
              reason: 'blocked',
              automatic: false,
            },
          }),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      const result = await api.confirmBlueskyHandle();

      expect(result.domainHandle).toEqual({
        domain: 'example.com',
        status: 'unavailable',
        reason: null,
        automatic: false,
      });
    });
  });

  describe('claimBlueskyDomainHandle', function () {
    test('It claims the domain handle', async function () {
      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        [`https://activitypub.api/.ghost/activitypub/v2/actions/bluesky/domain-handle`]: {
          async assert(_resource, init) {
            expect(init?.method).toEqual('POST');
          },
          response: JSONResponse({
            handle: 'index.example.com.ap.brid.gy',
            domainHandle: {
              domain: 'example.com',
              status: 'claiming',
              reason: null,
              automatic: false,
            },
          }),
        },
      });

      const api = new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );

      const result = await api.claimBlueskyDomainHandle();

      expect(result).toEqual({
        handle: 'index.example.com.ap.brid.gy',
        domainHandle: { domain: 'example.com', status: 'claiming', reason: null, automatic: false },
      });
    });
  });

  describe('checkBlueskyDomainHandle', function () {
    function apiAnswering(response: Response) {
      const fakeFetch = Fetch({
        'https://auth.api/': {
          response: JSONResponse({
            identities: [
              {
                token: 'fake-token',
              },
            ],
          }),
        },
        [`https://activitypub.api/.ghost/activitypub/v2/actions/bluesky/domain-handle/check`]: {
          async assert(_resource, init) {
            expect(init?.method).toEqual('POST');
          },
          response,
        },
      });

      return new ActivityPubAPI(
        new URL('https://activitypub.api'),
        new URL('https://auth.api'),
        'index',
        fakeFetch,
      );
    }

    test('It returns whether the domain can be used', async function () {
      const api = apiAnswering(
        JSONResponse({ domain: 'example.com', available: false, reason: 'taken' }),
      );

      expect(await api.checkBlueskyDomainHandle()).toEqual({
        domain: 'example.com',
        available: false,
      });
    });

    test('It rejects an answer it does not understand', async function () {
      const api = apiAnswering(JSONResponse({ domain: 'example.com' }));

      await expect(api.checkBlueskyDomainHandle()).rejects.toThrow();
    });
  });
});

describe('supportsBlueskyDomainHandles', function () {
  test('It is true when the account includes the domain handle field', function () {
    expect(supportsBlueskyDomainHandles({ blueskyDomainHandle: null })).toBe(true);
    expect(
      supportsBlueskyDomainHandles({
        blueskyDomainHandle: {
          domain: 'example.com',
          status: 'active',
          reason: null,
          automatic: false,
        },
      }),
    ).toBe(true);
  });

  test('It is false for older ActivityPub services, which leave the field out', function () {
    expect(supportsBlueskyDomainHandles({})).toBe(false);
    expect(supportsBlueskyDomainHandles(undefined)).toBe(false);
  });
});
