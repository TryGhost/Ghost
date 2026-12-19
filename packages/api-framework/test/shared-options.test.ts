import * as errors from '@tryghost/errors';
import assert from 'node:assert/strict';
import { z } from 'zod';
import * as shared from '../src/index.ts';

type Outcome = 'accepted' | 'refused';
type Rows = Array<[value: unknown, outcome: Outcome]>;

const objectId = '5ddc9141c35e7700383b2937';
const uuidV4 = 'f6d6a7b0-6c2e-4b8a-9f3d-2a1b0c9d8e7f';
const unprintable = { toString: 'x' };

const rules: Record<string, { rows: Rows }> = {
  id: {
    rows: [
      [objectId, 'accepted'],
      [objectId.toUpperCase(), 'accepted'],
      ['me', 'accepted'],
      ['ME', 'refused'],
      [[objectId], 'accepted'],
      ['', 'refused'],
      ['1', 'refused'],
      [1, 'refused'],
      ['not-me', 'refused'],
      ['member_id', 'refused'],
      ['me123', 'refused'],
      ['123me', 'refused'],
      [`${objectId}',member_id:'${objectId}`, 'refused'],
      ['me\n', 'refused'],
      [`${objectId}0`, 'refused'],
      [[objectId, objectId], 'refused'],
      [null, 'refused'],
      [undefined, 'refused'],
      [true, 'refused'],
      [{}, 'refused'],
      [unprintable, 'refused'],
    ],
  },
  page: {
    rows: [
      ['1', 'accepted'],
      ['0', 'accepted'],
      ['01', 'accepted'],
      ['99999999999999999999999', 'accepted'],
      ['9007199254740992', 'accepted'],
      [2, 'accepted'],
      [['3'], 'accepted'],
      ['', 'refused'],
      ['-1', 'refused'],
      ['1.5', 'refused'],
      [' 1', 'refused'],
      ['abc', 'refused'],
      ['+1', 'refused'],
      ['1.0', 'refused'],
      ['1e3', 'refused'],
      ['0x10', 'refused'],
      ['-0', 'refused'],
      [false, 'refused'],
      [[], 'refused'],
      [-0, 'refused'],
      [1.5, 'refused'],
      [1e21, 'refused'],
      [Number.NaN, 'refused'],
      [['1', '2'], 'refused'],
      [null, 'refused'],
      [undefined, 'refused'],
      [true, 'refused'],
      [unprintable, 'refused'],
    ],
  },
  limit: {
    rows: [
      ['15', 'accepted'],
      ['0', 'accepted'],
      ['1000', 'accepted'],
      ['007', 'accepted'],
      ['all', 'accepted'],
      [5, 'accepted'],
      [['5'], 'accepted'],
      [['all'], 'accepted'],
      ['ALL', 'refused'],
      ['', 'refused'],
      ['-1', 'refused'],
      ['10junk', 'refused'],
      ['junkall', 'refused'],
      ['10all', 'refused'],
      ['all ', 'refused'],
      [' 5', 'refused'],
      ['1e3', 'refused'],
      ['0x10', 'refused'],
      [true, 'refused'],
      [false, 'refused'],
      [[], 'refused'],
      [1.5, 'refused'],
      [['1', '2'], 'refused'],
      [null, 'refused'],
      [undefined, 'refused'],
      [unprintable, 'refused'],
    ],
  },
  columns: {
    rows: [
      ['id', 'accepted'],
      ['id,title', 'accepted'],
      ['id, title', 'accepted'],
      ['id,123', 'accepted'],
      [['id', 'title'], 'accepted'],
      [5, 'accepted'],
      ['', 'refused'],
      ['id-title', 'refused'],
      ['id;title', 'refused'],
      ['tïtle', 'refused'],
      [null, 'refused'],
      [[], 'refused'],
      [['id;'], 'refused'],
      [unprintable, 'refused'],
    ],
  },
  order: {
    rows: [
      ['published_at desc', 'accepted'],
      ['published_at DESC', 'accepted'],
      ['id', 'accepted'],
      ['title asc, id desc', 'accepted'],
      ['posts.title asc', 'accepted'],
      [['title asc', 'id desc'], 'accepted'],
      ['', 'refused'],
      ['id;', 'refused'],
      ['id-desc', 'refused'],
      ["title' or", 'refused'],
      ['tïtle', 'refused'],
      [null, 'refused'],
      [[], 'refused'],
      [['id;'], 'refused'],
      [unprintable, 'refused'],
    ],
  },
  uuid: {
    rows: [
      [uuidV4, 'accepted'],
      [uuidV4.toUpperCase(), 'accepted'],
      ['6ba7b810-9dad-11d1-80b4-00c04fd430c8', 'accepted'],
      ['00000000-0000-0000-0000-000000000000', 'accepted'],
      ['ffffffff-ffff-ffff-ffff-ffffffffffff', 'accepted'],
      ['FFFFFFFF-FFFF-FFFF-FFFF-FFFFFFFFFFFF', 'accepted'],
      ['f6d6a7b0-6c2e-8b8a-9f3d-2a1b0c9d8e7f', 'accepted'],
      [[uuidV4], 'accepted'],
      ['', 'refused'],
      ['not-a-uuid', 'refused'],
      ['f6d6a7b0-6c2e-0b8a-9f3d-2a1b0c9d8e7f', 'accepted'],
      ['f6d6a7b0-6c2e-9b8a-9f3d-2a1b0c9d8e7f', 'accepted'],
      ['f6d6a7b0-6c2e-4b8a-cf3d-2a1b0c9d8e7f', 'accepted'],
      ['f6d6a7b06c2e4b8a9f3d2a1b0c9d8e7f', 'refused'],
      [`{${uuidV4}}`, 'refused'],
      [null, 'refused'],
      [undefined, 'refused'],
      [5, 'refused'],
      [unprintable, 'refused'],
    ],
  },
  slug: {
    rows: [
      ['my-slug', 'accepted'],
      ['my_slug', 'accepted'],
      ['123', 'accepted'],
      [5, 'accepted'],
      [['my-slug'], 'accepted'],
      ['', 'refused'],
      ['My-Slug', 'refused'],
      ['my slug', 'refused'],
      ['my.slug', 'refused'],
      ['ü', 'refused'],
      [['a', 'b'], 'refused'],
      [null, 'refused'],
      [undefined, 'refused'],
      [unprintable, 'refused'],
    ],
  },
  name: {
    rows: [
      ['', 'accepted'],
      ['Anything at all; even <this>', 'accepted'],
      [null, 'accepted'],
      [undefined, 'accepted'],
      [{}, 'accepted'],
      [5, 'accepted'],
      [true, 'accepted'],
      [['a', 'b'], 'accepted'],
      [unprintable, 'refused'],
    ],
  },
  email: {
    rows: [
      ['test@example.com', 'accepted'],
      ['first.last+tag@example.co.uk', 'accepted'],
      ['TEST@EXAMPLE.COM', 'accepted'],
      ['üñî@example.com', 'accepted'],
      ['ü@ü.de', 'accepted'],
      [['test@example.com'], 'accepted'],
      ['"quoted"@example.com', 'refused'],
      ["o'neil@example.com", 'accepted'],
      ['', 'refused'],
      ['test', 'refused'],
      ['test@', 'refused'],
      ['@example.com', 'refused'],
      ['test@localhost', 'accepted'],
      ['test@example.com ', 'refused'],
      ['Test <test@example.com>', 'refused'],
      [null, 'refused'],
      [undefined, 'refused'],
      ['a..b@example.com', 'accepted'],
      ['test@[127.0.0.1]', 'accepted'],
      [unprintable, 'refused'],
    ],
  },
  from: {
    rows: [
      ['2020-01-01', 'accepted'],
      ['', 'accepted'],
      [null, 'accepted'],
    ],
  },
  to: {
    rows: [
      ['2020-01-01', 'accepted'],
      ['', 'accepted'],
      [null, 'accepted'],
    ],
  },
};

const names = Object.keys(rules);
const refusal = (name: string): [unknown, Outcome] =>
  rules[name]?.rows.find(([, outcome]) => outcome !== 'accepted') ?? [undefined, 'accepted'];
const refusedValue = (name: string) => refusal(name)[0];

const query = (frame: shared.Frame) => {
  frame.response = 'done';
};
const api = shared.pipeline(
  {
    docName: 'widgets',
    browse: { options: names, permissions: false, query },
    read: { data: names, permissions: false, query },
    publish: { data: names, permissions: false, query },
    count: { options: ['context'], data: names, permissions: false, query },
    check: { options: names, validation() {}, permissions: false, query },
    parse: shared.defineMethod({
      schema: { options: z.object({}) },
      options: names,
      permissions: false,
      query,
    }),
  },
  {},
);

async function expectOutcome(
  name: string,
  outcome: Outcome,
  channel: 'options' | 'data',
  call: () => Promise<unknown>,
) {
  if (outcome === 'accepted') {
    assert.equal(await call(), 'done');
    return;
  }
  await assert.rejects(call, (err: unknown) => {
    assert.ok(err instanceof errors.ValidationError);
    assert.equal(err.statusCode, 422);
    assert.equal(err.message, `Validation failed for ${channel}.`);
    assert.ok(String(err.property).startsWith(`${channel}.${name}`));
    return true;
  });
}

const show = (value: unknown) =>
  value === undefined ? 'undefined' : Number.isNaN(value) ? 'NaN' : JSON.stringify(value);

describe('Shared options', function () {
  for (const [name, { rows }] of Object.entries(rules)) {
    describe(name, function () {
      for (const [value, outcome] of rows) {
        it(`${outcome === 'accepted' ? 'accepts' : 'refuses'} ${show(value)} as an option`, async function () {
          await expectOutcome(name, outcome, 'options', () => api.browse({ [name]: value }));
        });

        it(`${outcome === 'accepted' ? 'accepts' : 'refuses'} ${show(value)} in a read's data`, async function () {
          await expectOutcome(name, outcome, 'data', () => api.read({ [name]: value }));
        });
      }
    });
  }

  it('checks the data of browse, read and publish methods', async function () {
    for (const name of names) {
      const [value, outcome] = refusal(name);
      await expectOutcome(name, outcome, 'data', () => api.browse({ [name]: value }, {}));
      await expectOutcome(name, outcome, 'data', () => api.read({ [name]: value }, {}));
      await expectOutcome(name, outcome, 'data', () => api.publish({ [name]: value }));
    }
  });

  it('checks no data of other methods', async function () {
    for (const name of names) {
      assert.equal(await api.count({ [name]: refusedValue(name) }), 'done');
    }
  });

  it('checks no request body that is a list', async function () {
    const body = JSON.parse('[{"id": "1", "slug": "Not A Slug", "from": "2020-01-01"}]');
    assert.equal(await api.read(body, {}), 'done');
  });

  it('checks page and limit for a method that validates itself, or declares a schema', async function () {
    for (const name of ['page', 'limit']) {
      await expectOutcome(name, 'refused', 'options', () =>
        api.check({ [name]: refusedValue(name) }),
      );
      await expectOutcome(name, 'refused', 'options', () =>
        api.parse({ [name]: refusedValue(name) }),
      );
    }
  });

  it('leaves the other options of a method that validates itself, or declares a schema, to that method', async function () {
    for (const name of names.filter((option) => option !== 'page' && option !== 'limit')) {
      assert.equal(await api.check({ [name]: refusedValue(name) }), 'done');
      assert.equal(await api.parse({ [name]: refusedValue(name) }), 'done');
    }
  });

  it('accepts the options it has no rule for', async function () {
    const values = {
      include: 'anything,at:all',
      formats: '',
      fields: 'id,123',
      filter: '',
      debug: { any: 'thing' },
    };
    const accepts = shared.pipeline(
      { browse: { options: Object.keys(values), permissions: false, query } },
      {},
    );
    assert.equal(await accepts.browse(values), 'done');
  });

  it('hands the method page and limit as numbers and the other options as text', async function () {
    const echo = shared.pipeline(
      {
        browse: {
          options: names,
          permissions: false,
          query(frame: shared.Frame) {
            const options = { ...frame.options };
            Reflect.deleteProperty(options, 'context');
            frame.response = options;
          },
        },
        read: {
          data: names,
          permissions: false,
          query(frame: shared.Frame) {
            frame.response = frame.data;
          },
        },
      },
      {},
    );

    assert.deepEqual(
      await echo.browse({
        page: '2',
        limit: ['5'],
        id: [objectId],
        slug: 2020,
        order: ['title asc'],
        name: null,
      }),
      { page: 2, limit: 5, id: objectId, slug: '2020', order: ['title asc'], name: null },
    );
    assert.deepEqual(await echo.browse({ page: '99999999999999999999999', limit: 'all' }), {
      page: Number.MAX_SAFE_INTEGER,
      limit: 'all',
    });
    assert.deepEqual(await echo.read({ slug: 2020 }), { slug: '2020' });
  });
});
