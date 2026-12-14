import assert from 'node:assert/strict';
import { agentProvider, matchers, mockManager } from '../utils/e2e-framework';
import { getPublicKeyInfo } from '../../core/server/lib/public-jwk';

const { anyString, anyEtag } = matchers;
const settingsCache = require('../../core/shared/settings-cache');

describe('.well-known', function () {
  let agentGhostAPI: Awaited<ReturnType<typeof agentProvider.getGhostAPIAgent>>;

  beforeAll(async function () {
    agentGhostAPI = await agentProvider.getGhostAPIAgent();
  });

  afterAll(function () {
    mockManager.restore();
  });

  describe('GET /jwks.json', function () {
    it('should return a JWKS', async function () {
      await agentGhostAPI
        .get('/.well-known/jwks.json')
        .expectStatus(200)
        .matchBodySnapshot({
          keys: [
            {
              kid: anyString,
              n: anyString,
            },
          ],
        })
        .matchHeaderSnapshot({
          etag: anyEtag,
        });
    });
  });

  describe('GET /explore/jwks.json', function () {
    it('should return the explore signing key, cached like the staff JWKS', async function () {
      await agentGhostAPI
        .get('/.well-known/explore/jwks.json')
        .expectStatus(200)
        .matchBodySnapshot({
          keys: [
            {
              kid: anyString,
              n: anyString,
            },
          ],
        })
        .matchHeaderSnapshot({
          etag: anyEtag,
        });
    });

    it('publishes the explore key, not the staff or members key', async function () {
      const { body: explore } = await agentGhostAPI
        .get('/.well-known/explore/jwks.json')
        .expectStatus(200);
      const { body: staff } = await agentGhostAPI.get('/.well-known/jwks.json').expectStatus(200);
      const kidOf = async (key: string) =>
        (await getPublicKeyInfo(settingsCache.get(key, { resolve: false }).value)).kid;

      assert.deepEqual(
        explore.keys.map((key: { kid: string }) => key.kid),
        [await kidOf('explore_private_key')],
      );
      assert.notEqual(explore.keys[0].kid, staff.keys[0].kid);
      assert.notEqual(explore.keys[0].kid, await kidOf('members_private_key'));
    });
  });
});
