import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { decode, verify, type JwtPayload } from 'jsonwebtoken';
import sinon from 'sinon';

import {
  ExplorePingService,
  type ExplorePingServiceDeps,
} from '../../../../../core/server/services/explore-ping/explore-ping-service';
import { createLoggingFake } from '../../../../utils/logging-utils';
import { staticSigningKeys } from '../../../../utils/signing-keys';

const exploreKeys = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'pkcs1', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
});

// The Ghost version the payload must report: package.json's version without any
// build suffix, read independently of the @tryghost/version module the service uses.
const { version: packageVersion }: { version: string } = require('../../../../../package.json');
const expectedVersion = packageVersion.split('+')[0];

type RequestFn = ExplorePingServiceDeps['request'];
type StatsApi = NonNullable<NonNullable<ExplorePingServiceDeps['statsService']>['api']>;

// Each method of a dependency as a stub typed with that method's signature.
type StubbedMethods<T> = {
  [K in keyof T]: T[K] extends (...args: infer A) => infer R ? sinon.SinonStub<A, R> : never;
};

type GetStub = sinon.SinonStub<[string], unknown>;
type RequestStub = sinon.SinonStub<Parameters<RequestFn>, ReturnType<RequestFn>>;
type PostsStub = { stats: StubbedMethods<ExplorePingServiceDeps['posts']['stats']> };
type MembersStub = { stats: StubbedMethods<ExplorePingServiceDeps['members']['stats']> };
type StatsServiceStub = { api: { mrr: StubbedMethods<NonNullable<StatsApi['mrr']>> } };

describe('ExplorePingService', function () {
  let explorePingService: ExplorePingService;
  let settingsCacheStub: { get: GetStub };
  let configStub: { get: GetStub };
  let loggingStub: ReturnType<typeof createLoggingFake>;
  let requestStub: RequestStub;
  let postsStub: PostsStub;
  let membersStub: MembersStub;
  let statsServiceStub: StatsServiceStub;
  let signingKeys: ReturnType<typeof staticSigningKeys>;

  beforeEach(function () {
    // Setup stubs
    settingsCacheStub = {
      get: sinon.stub(),
    };

    settingsCacheStub.get.withArgs('site_uuid').returns('123e4567-e89b-12d3-a456-426614174000');
    settingsCacheStub.get.withArgs('active_theme').returns('alto');
    settingsCacheStub.get.withArgs('explore_ping').returns(true);
    settingsCacheStub.get.withArgs('explore_ping_growth').returns(false);
    settingsCacheStub.get.withArgs('facebook').returns('my-profile');
    settingsCacheStub.get.withArgs('twitter').returns('my-handle');
    settingsCacheStub.get.withArgs('stripe_connect_livemode').returns(null);

    configStub = {
      get: sinon.stub(),
    };

    configStub.get.withArgs('url').returns('https://example.com');
    configStub.get.withArgs('explore:update_url').returns('https://explore.testing.com');

    loggingStub = createLoggingFake();

    requestStub = sinon.stub();

    // `sinon.stub()` infers each method's signature from the annotation on a
    // plain assignment but not through a chained `.resolves()`, so these are
    // configured after construction, like the settings and config stubs above.
    postsStub = {
      stats: {
        getTotalPostsPublished: sinon.stub(),
        getMostRecentlyPublishedPostDate: sinon.stub(),
        getFirstPublishedPostDate: sinon.stub(),
      },
    };

    postsStub.stats.getTotalPostsPublished.resolves(100);
    postsStub.stats.getMostRecentlyPublishedPostDate.resolves(new Date('2023-01-01'));
    postsStub.stats.getFirstPublishedPostDate.resolves(new Date('2020-01-01'));

    membersStub = {
      stats: {
        getTotalMembers: sinon.stub(),
      },
    };

    membersStub.stats.getTotalMembers.resolves(50);

    statsServiceStub = {
      api: {
        mrr: {
          getCurrentMrr: sinon.stub(),
        },
      },
    };

    statsServiceStub.api.mrr.getCurrentMrr.resolves([{ currency: 'usd', mrr: 1000 }]);

    signingKeys = staticSigningKeys(exploreKeys.privateKey);

    explorePingService = new ExplorePingService({
      settingsCache: settingsCacheStub,
      config: configStub,
      logging: loggingStub,
      request: requestStub,
      posts: postsStub,
      members: membersStub,
      statsService: statsServiceStub,
      signingKeys,
    });
  });

  afterEach(function () {
    sinon.restore();
  });

  describe('Payload with default settings', function () {
    it('constructs correct payload', async function () {
      const payload = await explorePingService.constructPayload();

      assert.deepEqual(payload, {
        ghost: expectedVersion,
        site_uuid: '123e4567-e89b-12d3-a456-426614174000',
        url: 'https://example.com',
        theme: 'alto',
        facebook: 'my-profile',
        twitter: 'my-handle',
        posts_total: 100,
        posts_last: '2023-01-01T00:00:00.000Z',
        posts_first: '2020-01-01T00:00:00.000Z',
      });
    });

    it('returns null for post stats if no posts', async function () {
      postsStub.stats.getFirstPublishedPostDate.resolves(null);
      postsStub.stats.getMostRecentlyPublishedPostDate.resolves(null);
      postsStub.stats.getTotalPostsPublished.resolves(null);

      const payload = await explorePingService.constructPayload();
      assert.equal(payload.posts_first, null);
      assert.equal(payload.posts_last, null);
      assert.equal(payload.posts_total, null);
    });

    it('does not include member stats when setting is disabled', async function () {
      // When explore_ping_growth is disabled (default), member stats should not be included
      const payload = await explorePingService.constructPayload();
      assert.equal(payload.members_total, undefined);
      assert.equal(payload.mrr, undefined);
    });
  });

  describe('Payload with growth enabled', function () {
    beforeEach(function () {
      settingsCacheStub.get.withArgs('explore_ping_growth').returns(true);
    });

    it('returns empty mrr array when Stripe is in test mode (livemode is null)', async function () {
      // stripe_connect_livemode is null by default (test mode)
      const payload = await explorePingService.constructPayload();

      assert.deepEqual(payload, {
        ghost: expectedVersion,
        site_uuid: '123e4567-e89b-12d3-a456-426614174000',
        url: 'https://example.com',
        theme: 'alto',
        facebook: 'my-profile',
        twitter: 'my-handle',
        posts_total: 100,
        posts_last: '2023-01-01T00:00:00.000Z',
        posts_first: '2020-01-01T00:00:00.000Z',
        members_total: 50,
        mrr: [],
      });
    });

    it('returns empty mrr array when Stripe is in test mode (livemode is false)', async function () {
      settingsCacheStub.get.withArgs('stripe_connect_livemode').returns(false);
      const payload = await explorePingService.constructPayload();

      assert.deepEqual(payload.mrr, []);
      assert.equal(payload.members_total, 50);
    });

    it('returns MRR array by currency when Stripe is in live mode', async function () {
      settingsCacheStub.get.withArgs('stripe_connect_livemode').returns(true);
      const payload = await explorePingService.constructPayload();

      assert.deepEqual(payload, {
        ghost: expectedVersion,
        site_uuid: '123e4567-e89b-12d3-a456-426614174000',
        url: 'https://example.com',
        theme: 'alto',
        facebook: 'my-profile',
        twitter: 'my-handle',
        posts_total: 100,
        posts_last: '2023-01-01T00:00:00.000Z',
        posts_first: '2020-01-01T00:00:00.000Z',
        members_total: 50,
        mrr: [{ currency: 'usd', mrr: 1000 }],
      });
    });

    it('returns MRR for multiple currencies when Stripe is in live mode', async function () {
      settingsCacheStub.get.withArgs('stripe_connect_livemode').returns(true);
      statsServiceStub.api.mrr.getCurrentMrr.resolves([
        { currency: 'usd', mrr: 1000 },
        { currency: 'eur', mrr: 500 },
        { currency: 'gbp', mrr: 250 },
      ]);

      const payload = await explorePingService.constructPayload();

      assert.deepEqual(payload.mrr, [
        { currency: 'usd', mrr: 1000 },
        { currency: 'eur', mrr: 500 },
        { currency: 'gbp', mrr: 250 },
      ]);
    });

    it('returns null for post stats if getTotalPostsPublished throws an error', async function () {
      postsStub.stats.getTotalPostsPublished.rejects(new Error('Test error'));

      const payload = await explorePingService.constructPayload();
      assert.equal(payload.posts_total, null);
      assert.equal(payload.posts_last, null);
      assert.equal(payload.posts_first, null);
    });

    it('returns null for members_total if getTotalMembers throws an error', async function () {
      membersStub.stats.getTotalMembers.rejects(new Error('Test error'));

      const payload = await explorePingService.constructPayload();
      assert.equal(payload.members_total, null);
      assert.equal(payload.mrr, null);
    });

    it('returns empty mrr array when statsService is not available', async function () {
      explorePingService = new ExplorePingService({
        settingsCache: settingsCacheStub,
        config: configStub,
        logging: loggingStub,
        request: requestStub,
        posts: postsStub,
        members: membersStub,
        statsService: null,
        signingKeys,
      });
      settingsCacheStub.get.withArgs('stripe_connect_livemode').returns(true);

      const payload = await explorePingService.constructPayload();

      assert.deepEqual(payload.mrr, []);
      assert.equal(payload.members_total, 50);
    });
  });

  describe('makeRequest', function () {
    const EXPLORE_URL = 'https://explore.testing.com/api/v1/update/';
    // Non-ASCII text makes the UTF-8 body longer than the string, so hashing
    // anything but the exact bytes sent gives a different digest.
    const payload = {
      ghost: '6.0.0',
      site_uuid: '123e4567-e89b-12d3-a456-426614174000',
      url: 'https://example.com/blog/',
      theme: 'alto',
      facebook: 'café',
      twitter: '🐛',
    };

    function sent() {
      sinon.assert.calledOnce(requestStub);
      const [url, options] = requestStub.firstCall.args;
      return {
        url,
        body: options.body as string,
        headers: options.headers as Record<string, string>,
      };
    }

    function publicKeyFor(kid: string | undefined) {
      return signingKeys.getJwks().then(({ keys }) => {
        const jwk = keys.find((key) => key.kid === kid);
        assert.ok(jwk, `No published key for kid ${kid}`);
        return crypto.createPublicKey({ key: jwk, format: 'jwk' });
      });
    }

    it('sends the payload as JSON with a token signed by the published explore key', async function () {
      requestStub.resolves({ statusCode: 200, statusMessage: 'OK' });

      await explorePingService.makeRequest(EXPLORE_URL, payload);

      const { url, body, headers } = sent();
      assert.equal(url, EXPLORE_URL);
      assert.equal(body, JSON.stringify(payload));
      assert.deepEqual(Object.keys(headers).toSorted(), ['Content-Type', 'X-Ghost-Explore-Token']);
      assert.equal(headers['Content-Type'], 'application/json');

      const token = headers['X-Ghost-Explore-Token'];
      const header = decode(token, { complete: true })?.header;
      assert.deepEqual(header, {
        alg: 'RS256',
        typ: 'JWT',
        kid: (await signingKeys.getSigningKey()).kid,
      });
      // Verifies against the JWKS entry for the token's kid, as Explore would
      verify(token, await publicKeyFor(header?.kid), { algorithms: ['RS256'] });
      sinon.assert.notCalled(loggingStub.warn);
    });

    it('binds the token to the site, the Explore URL and the exact body bytes for 5 minutes', async function () {
      const now = Date.UTC(2026, 11, 12, 10, 0, 0);
      sinon.useFakeTimers({ now, toFake: ['Date'] });
      requestStub.resolves({ statusCode: 200, statusMessage: 'OK' });

      await explorePingService.makeRequest(EXPLORE_URL, payload);

      const { body, headers } = sent();
      const claims = decode(headers['X-Ghost-Explore-Token']) as JwtPayload;
      const bodyHash = crypto
        .createHash('sha256')
        .update(Buffer.from(body, 'utf8'))
        .digest('base64')
        .replace(/=+$/, '')
        .replaceAll('+', '-')
        .replaceAll('/', '_');
      assert.deepEqual(claims, {
        iss: 'https://example.com/blog/',
        sub: '123e4567-e89b-12d3-a456-426614174000',
        aud: EXPLORE_URL,
        iat: now / 1000,
        exp: now / 1000 + 5 * 60,
        body_sha256: bodyHash,
      });
    });

    it('still sends the ping, unsigned, when signing fails', async function () {
      signingKeys.getSigningKey = sinon.stub().rejects(new Error('No explore signing key'));
      requestStub.resolves({ statusCode: 200, statusMessage: 'OK' });

      await explorePingService.makeRequest(EXPLORE_URL, payload);

      const { body, headers } = sent();
      assert.equal(body, JSON.stringify(payload));
      assert.deepEqual(headers, { 'Content-Type': 'application/json' });
      sinon.assert.calledOnceWithExactly(
        loggingStub.warn,
        'Failed to sign Explore ping, sending it unsigned',
        { error: 'No explore signing key', context: 'explore-ping-service' },
      );
    });

    it('refuses to sign with a key under 2048 bits, and sends the ping unsigned', async function () {
      // The fixed legacy 1024-bit key other token tests use
      const legacyKey =
        '-----BEGIN RSA PRIVATE KEY-----\nMIICWwIBAAKBgQCea7oriNoFgxnY/JgFDpNRlxLMVIapfoMQTCJMWkH9pDYoAq/8GF6q0yTd\nn5+AS7TGasCjgNGW6miEbBDBaQy8hS8hWqhaRKY6Sy8/11KyAC8y5cs+QW4dFY2JvnXO6UpE\nFaTtHR7oAtTSZJ9D9i/FN+2wAoO/4193Leoqqw1dJwIDAQABAoGAeqejo5M4Yi4n9AVV2gx3\n6SLTrhn/jPljllmr8HutPilGuOGjycZAfXguwdyVjKqQ01LRxYW2QGdK9sQIkQa5kXjzTtLa\ndtHYcplk0rTTsdjbvZ31AKNTNYn5s+PhGGb0Gc9n8co18K75ol8VPG8lpXjUUCWsb2xcV7wA\nQuHkOukCQQD7TluL8I4tHXzREIW3OZeLTyRlPEIn5cDdPPEIHrAIu4WJ50zAbkMH7W4HBmWf\ntafxSgWcRsdMIZn//wZV3goLAkEAoWE6/LgKgowSouIjbRdekw7QPZMvN2LUV0a0GZHpSA2K\nzzyvOsW1dU9EO+WhCpdfoikuxWiPtN+byAe2sbBG1QJALuKgm8wmim488jhV6ig5iMkcLjL+\n2Li5sc0D3xLynr51nJPlsuUfZmQ6qd7cqN5YVeEMiOp/lkmSlLs8sFp7nwJAKEkFWKD4vq4I\n2PBqt4jl6v//q99aIhFhwIe93cQ23+3BgQo9FAbWzXoEJo+kK+itzuVI766ycQyA7uY+DQ1c\nIQJAER3D4lsY5wnE+01eqk8NfF7TO+u4ezWs/rmNyn3hapskgV0xqn+FanXeVJ5K7B3AzabR\na4/tLo88gWEfcow6WQ==\n-----END RSA PRIVATE KEY-----\n';
      explorePingService.signingKeys = staticSigningKeys(legacyKey);
      requestStub.resolves({ statusCode: 200, statusMessage: 'OK' });

      await explorePingService.makeRequest(EXPLORE_URL, payload);

      assert.deepEqual(sent().headers, { 'Content-Type': 'application/json' });
      sinon.assert.calledOnceWithMatch(
        loggingStub.warn,
        'Failed to sign Explore ping, sending it unsigned',
        { error: sinon.match(/2048/) },
      );
    });

    it('sends the ping unsigned when the payload has no site UUID to sign for', async function () {
      requestStub.resolves({ statusCode: 200, statusMessage: 'OK' });

      await explorePingService.makeRequest(EXPLORE_URL, { ...payload, site_uuid: null });

      assert.deepEqual(sent().headers, { 'Content-Type': 'application/json' });
      sinon.assert.calledOnce(loggingStub.warn);
    });

    it('handles request errors gracefully', async function () {
      requestStub.rejects(new Error('Network error'));

      await explorePingService.makeRequest(EXPLORE_URL, payload);

      sinon.assert.calledOnce(loggingStub.warn);
      assert.equal(loggingStub.warn.firstCall.args[0], 'Explore Error');
      assert.equal(loggingStub.warn.firstCall.args[1], 'Network error');
    });
  });

  describe('ping', function () {
    it('does not ping if explore URL is not set', async function () {
      configStub.get.withArgs('explore:update_url').returns(null);

      await explorePingService.ping();

      sinon.assert.notCalled(requestStub);
      sinon.assert.calledOnce(loggingStub.warn);
      assert.equal(loggingStub.warn.firstCall.args[0], 'Explore URL not set');
    });

    it('does not ping if explore ping is disabled', async function () {
      settingsCacheStub.get.withArgs('explore_ping').returns(false);

      await explorePingService.ping();

      sinon.assert.notCalled(requestStub);
    });

    it('pings with constructed payload when properly configured', async function () {
      requestStub.resolves({ statusCode: 200, statusMessage: 'OK' });

      await explorePingService.ping();

      sinon.assert.calledOnce(requestStub);
      assert.equal(requestStub.firstCall.args[0], 'https://explore.testing.com');
      const payload = await explorePingService.constructPayload();
      assert.equal(requestStub.firstCall.args[1].body, JSON.stringify(payload));
    });
  });
});
