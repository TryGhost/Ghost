import assert from 'node:assert/strict';
import errors from '@tryghost/errors';
import type { Step } from '../../../../../core/server/lib/filters';

// Use the CJS instances the filter stage reaches, so a parsed filter is the same Condition class.
const {
  alias,
  builder: f,
  defaultTo,
  defaultUnless,
  drop,
  enforce,
  isCondition,
  narrow,
  never,
  only,
  parseCondition,
  parseFilter,
}: typeof import('../../../../../core/server/lib/filters') = require('../../../../../core/server/lib/filters');
const { pipeline } = require('@tryghost/api-framework');
const localUtils = require('../../../../../core/server/api/endpoints/utils');

function browseWith(transforms?: Step | readonly Step[]) {
  let received: unknown;
  const api = pipeline(
    {
      docName: 'widgets',
      browse: {
        options: ['filter'],
        filterTransforms: transforms,
        permissions: false,
        query(frame: { options: { filter?: unknown } }) {
          received = frame.options.filter;
        },
      },
    },
    { prepareFilter: localUtils.prepareFilter, serializers: { input: {}, output: {} } },
  );
  return async (filter: unknown, context: Record<string, unknown> = {}) => {
    await api.browse({ filter, context });
    return received;
  };
}

function nodeOf(value: unknown) {
  assert.ok(isCondition(value), 'expected the query to receive a parsed filter');
  return value.node;
}

const draftsAndPublished = f.in('status', ['draft', 'published']);

describe('API filter stage', function () {
  const applied: Array<[string, Step | readonly Step[], unknown, string]> = [
    ['parses filter text when the method has no transforms', [], 'tag:news', 'tag:news'],
    [
      'reads a list of filter texts as the OR of them',
      [],
      ['tag:news+status:draft', 'tag:sport'],
      '(tag:news+status:draft),tag:sport',
    ],
    [
      'applies a list of transforms in order',
      [
        narrow(f.eq('type', 'post')),
        defaultUnless((key) => key.endsWith('status'), draftsAndPublished),
      ],
      'tag:news',
      '(tag:news+type:post)+status:[draft,published]',
    ],
    ['narrows the filter', narrow(f.eq('type', 'post')), 'tag:news', '(tag:news)+type:post'],
    [
      'narrows an absent filter to the condition',
      narrow(f.eq('type', 'post')),
      undefined,
      'type:post',
    ],
    [
      'enforces its condition over the caller statement on the same key',
      enforce(f.eq('type', 'post')),
      'type:page',
      'type:post',
    ],
    [
      'defaults an absent filter',
      defaultTo(f.eq('status', 'published')),
      undefined,
      'status:published',
    ],
    ['defaults empty filter text', defaultTo(f.eq('status', 'published')), '', 'status:published'],
    [
      'keeps the caller statement over a default on the same key',
      defaultTo(f.eq('status', 'published')),
      'status:draft',
      'status:draft',
    ],
    [
      'defaults unless a key matches',
      defaultUnless((key) => key.endsWith('status'), draftsAndPublished),
      'tag:news',
      '(tag:news)+status:[draft,published]',
    ],
    [
      'skips the default when a key matches',
      defaultUnless((key) => key.endsWith('status'), draftsAndPublished),
      'email.status:sent',
      'email.status:sent',
    ],
    [
      'drops the statements it rejects',
      drop((key) => key === 'html'),
      'html:foo+tag:news+status:draft',
      'tag:news+status:draft',
    ],
    ['renames keys', alias({ tag: 'tags.slug' }), 'tag:news', 'tags.slug:news'],
  ];

  for (const [name, transforms, filter, expected] of applied) {
    it(name, async function () {
      const received = await browseWith(transforms)(filter);
      assert.deepEqual(nodeOf(received), parseFilter(expected));
    });
  }

  it('gives the query no filter when the transforms drop every statement', async function () {
    const received = await browseWith(drop((key) => key === 'html'))('html:foo');
    assert.equal(received, undefined);
  });

  const refused: Array<[string, Step | readonly Step[], unknown]> = [
    ['refuses text that does not parse', [], 'status:'],
    ['refuses a list with an empty part', [], ['tag:news', '']],
    ['refuses a list with a part that is not text', [], ['tag:news', { tag: 'sport' }]],
    ['refuses a filter that is neither text nor parsed', [], { status: 'draft' }],
    ['refuses a key the method never accepts', never(['password']), 'password:secret'],
    ['refuses a key outside the ones the method accepts', only(['tag']), 'status:draft'],
  ];

  for (const [name, transforms, filter] of refused) {
    it(name, async function () {
      await assert.rejects(browseWith(transforms)(filter), (err: unknown) => {
        assert.ok(err instanceof errors.BadRequestError);
        assert.equal(err.message, 'Error parsing filter');
        return true;
      });
    });
  }

  it('passes a parsed filter from an in-process caller through when the method has no transforms', async function () {
    const condition = parseCondition('status:draft');
    assert.equal(await browseWith()(condition), condition);
  });

  it('hands each transform the request context', async function () {
    const publishedForPublic: Step = (filter, { context }) =>
      context?.public ? narrow(f.eq('status', 'published'))(filter, {}) : filter;

    const received = await browseWith(publishedForPublic)('tag:news', { public: true });
    assert.deepEqual(nodeOf(received), parseFilter('(tag:news)+status:published'));
  });

  it('applies the method transforms to a parsed filter from an in-process caller', async function () {
    const received = await browseWith(narrow(f.eq('type', 'post')))(parseCondition('status:draft'));
    assert.deepEqual(nodeOf(received), parseFilter('(status:draft)+type:post'));
  });
});
