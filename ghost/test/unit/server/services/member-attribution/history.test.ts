import assert from 'node:assert/strict';

// @ts-expect-error JavaScript module has no type declarations
import UrlHistory from '../../../../../core/server/services/member-attribution/url-history';

describe('UrlHistory', function () {
  it('sets history to empty array if invalid', function () {
    const inputs = [
      'string',
      undefined,
      12,
      null,
      {},
      NaN,
      [
        {
          time: 1,
          path: '/test',
        },
        't',
      ],
      [{}],
      ['test'],
      [0],
      [undefined],
      [NaN],
      [[]],
      [
        {
          time: 'test',
          path: 'test',
        },
      ],
      [
        {
          path: 'test',
        },
      ],
      [
        {
          time: 123,
        },
      ],
      [
        {
          time: 123,
          type: 'post',
        },
      ],
      [
        {
          time: 123,
          id: 'id',
        },
      ],
      [
        {
          time: 123,
          type: 123,
          id: 'test',
        },
      ],
      [
        {
          time: 123,
          type: 'invalid',
          id: 'test',
        },
      ],
      [
        {
          time: 123,
          type: 'post',
          id: 123,
        },
      ],
      [
        {
          time: Date.now(),
          path: '/test',
          utmSource: 1,
        },
      ],
      [
        {
          time: Date.now(),
          referrerSource: 'ghost-explore',
          referrerUrl: { href: 'https://ghost.org' },
        },
      ],
    ];

    for (const input of inputs) {
      const history = UrlHistory.create(input);
      assert.deepEqual(history.history, []);
    }
  });

  it('sets history for valid arrays', function () {
    const inputs = [
      [],
      [
        {
          time: Date.now(),
          path: '/test',
        },
      ],
      [
        {
          time: Date.now(),
          type: 'post',
          id: '123',
        },
      ],
      [
        {
          time: Date.now(),
          type: 'post',
          id: '123',
          referrerSource: 'ghost-explore',
          referrerMedium: null,
          referrerUrl: 'https://ghost.org',
        },
      ],
      [
        {
          time: Date.now(),
          referrerSource: 'ghost-explore',
          referrerMedium: null,
          referrerUrl: 'https://ghost.org',
        },
      ],
      [
        {
          time: Date.now(),
          path: '/test',
          utmSource: 'newsletter',
          utmMedium: null,
        },
      ],
    ];
    for (const input of inputs) {
      const history = UrlHistory.create(input);
      assert.deepEqual(history.history, input);
    }
  });

  it('removes entries older than 24 hours', function () {
    const input = [
      {
        time: Date.now() - 1000 * 60 * 60 * 25,
        path: '/old',
      },
      {
        time: Date.now() - 1000 * 60 * 60 * 23,
        path: '/not-old',
      },
      {
        time: Date.now() - 1000 * 60 * 60 * 25,
        type: 'post',
        id: 'old',
      },
    ];
    const history = UrlHistory.create(input);
    assert.deepEqual(history.history, [input[1]]);
  });
});
