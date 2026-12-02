import assert from 'node:assert/strict';
import sinon from 'sinon';
// @ts-expect-error This module lacks type definitions.
import serializers from '../../../../../../../core/server/api/endpoints/utils/serializers';
// @ts-expect-error This module lacks type definitions.
import urlService from '../../../../../../../core/server/services/url';
import { tables } from '../../../../../../../core/server/data/schema';
import {
  type Condition,
  parseCondition,
  parseFilter,
} from '../../../../../../../core/server/lib/filters';
const postsSchema = tables.posts;

type FrameOutput = {
  filter?: Condition;
  order?: string;
  selectRaw?: string;
  formats?: string | string[];
  columns?: string[];
  withRelated?: string[];
};

type UrlColumns = { routerType: string; columns: string[] };

function testFrame<T extends { options: object }>(
  value: T,
): T & {
  options: T['options'] & FrameOutput;
  forcedUrlRelations?: string[];
  forcedUrlColumns?: UrlColumns;
} {
  return value;
}

describe('Unit: endpoints/utils/serializers/input/pages', function () {
  afterEach(function () {
    sinon.restore();
  });

  describe('browse', function () {
    it('forces required relations on a Content API browse without fields narrowing', function () {
      sinon.stub(Object.getPrototypeOf(urlService), 'getRequiredRelations').returns(['tags']);

      const frame = testFrame({
        apiType: 'content',
        options: {
          context: { api_key: { id: 1, type: 'content' } },
        },
      });

      serializers.input.pages.browse({}, frame);

      assert.ok(frame.options.withRelated?.includes('tags'));
      assert.deepEqual(frame.forcedUrlRelations, ['tags']);
    });

    it('keeps the full admin default relations when forcing fires on a plain admin browse', function () {
      sinon
        .stub(Object.getPrototypeOf(urlService), 'getRequiredRelations')
        .returns(['tags', 'authors']);

      const frame = testFrame({
        apiType: 'admin',
        options: {
          context: { user: 1 },
        },
      });

      serializers.input.pages.browse({}, frame);

      assert.deepEqual(frame.options.withRelated, [
        'tags',
        'authors',
        'authors.roles',
        'tiers',
        'count.signups',
        'count.paid_conversions',
      ]);
      assert.equal(frame.forcedUrlRelations, undefined);
    });

    it('default', function () {
      const apiConfig = {};
      const frame = testFrame({
        apiType: 'content',
        options: {
          context: {},
        },
      });

      serializers.input.pages.browse(apiConfig, frame);
      assert.deepEqual(frame.options.filter?.node, parseFilter('type:page'));
    });

    it('combine status+tag filters', function () {
      const apiConfig = {};
      const frame = testFrame({
        apiType: 'content',
        options: {
          filter: parseCondition('status:published+tag:eins'),
          context: {},
        },
      });

      serializers.input.pages.browse(apiConfig, frame);
      assert.deepEqual(
        frame.options.filter?.node,
        parseFilter('(status:published+tag:eins)+type:page'),
      );
    });

    it('only tag filters', function () {
      const apiConfig = {};
      const frame = testFrame({
        apiType: 'content',
        options: {
          filter: parseCondition('tag:eins'),
          context: {},
        },
      });

      serializers.input.pages.browse(apiConfig, frame);
      assert.deepEqual(frame.options.filter?.node, parseFilter('(tag:eins)+type:page'));
    });

    it('remove mobiledoc and lexical option from formats', function () {
      const apiConfig = {};
      const frame = testFrame({
        apiType: 'content',
        options: {
          formats: ['html', 'mobiledoc', 'lexical', 'plaintext'],
          context: {},
        },
      });

      serializers.input.pages.browse(apiConfig, frame);
      assert(!frame.options.formats.includes('mobiledoc'));
      assert(!frame.options.formats.includes('lexical'));
      assert(frame.options.formats.includes('html'));
      assert(frame.options.formats.includes('plaintext'));
    });

    describe('Content API', function () {
      it('selects all columns from the posts schema but mobiledoc and lexical when no columns are specified', function () {
        const apiConfig = {};
        const frame = testFrame({
          apiType: 'content',
          options: {
            context: {},
          },
        });

        serializers.input.pages.browse(apiConfig, frame);
        const columns = Object.keys(postsSchema);
        const parsedSelectRaw = frame.options.selectRaw?.split(',').map((column) => column.trim());
        assert.deepEqual(
          parsedSelectRaw,
          columns.filter(
            (column) => !column.startsWith('@@') && !['mobiledoc', 'lexical'].includes(column),
          ),
        );
      });

      it('strips mobiledoc and lexical columns from a specified columns option', function () {
        const apiConfig = {};
        const frame = testFrame({
          apiType: 'content',
          options: {
            context: {},
            columns: ['id', 'mobiledoc', 'lexical', 'visibility'],
          },
        });

        serializers.input.pages.browse(apiConfig, frame);
        assert.deepEqual(frame.options.columns, ['id', 'visibility']);
      });

      it('forces visibility column if columns are specified', function () {
        const apiConfig = {};
        const frame = testFrame({
          apiType: 'content',
          options: {
            context: {},
            columns: ['id'],
          },
        });

        serializers.input.pages.browse(apiConfig, frame);
        assert.deepEqual(frame.options.columns, ['id', 'visibility']);
      });

      it('strips mobiledoc and lexical columns from a specified selectRaw option', function () {
        const apiConfig = {};
        const frame = testFrame({
          apiType: 'content',
          options: {
            context: {},
            selectRaw: 'id, mobiledoc, lexical',
          },
        });

        serializers.input.posts.browse(apiConfig, frame);
        assert.equal(frame.options.selectRaw, 'id');
      });
    });
  });

  describe('read', function () {
    it('content api default', function () {
      const apiConfig = {};
      const frame = testFrame({
        apiType: 'content',
        options: {
          context: {},
        },
        data: {},
      });

      serializers.input.pages.read(apiConfig, frame);
      assert.deepEqual(frame.options.filter?.node, parseFilter('type:page'));
    });

    it('content api default (with context)', function () {
      const apiConfig = {};
      const frame = testFrame({
        apiType: 'content',
        options: {
          context: {
            user: 0,
            api_key: {
              id: 1,
              type: 'content',
            },
          },
        },
        data: {},
      });

      serializers.input.pages.read(apiConfig, frame);
      assert.deepEqual(frame.options.filter?.node, parseFilter('type:page'));
    });

    it('admin api default', function () {
      const apiConfig = {};
      const frame = testFrame({
        apiType: 'admin',
        options: {
          context: {
            user: 0,
            api_key: {
              id: 1,
              type: 'admin',
            },
          },
        },
        data: {},
      });

      serializers.input.pages.read(apiConfig, frame);
      assert.deepEqual(
        frame.options.filter?.node,
        parseFilter('(type:page)+status:[draft,published,scheduled]'),
      );
    });

    it('custom status filter', function () {
      const apiConfig = {};
      const frame = testFrame({
        apiType: 'admin',
        options: {
          filter: parseCondition('status:draft'),
          context: {
            user: 0,
            api_key: {
              id: 1,
              type: 'admin',
            },
          },
        },
        data: {},
      });

      serializers.input.pages.read(apiConfig, frame);
      assert.deepEqual(frame.options.filter?.node, parseFilter('(status:draft)+type:page'));
    });

    it('remove mobiledoc option from formats', function () {
      const apiConfig = {};
      const frame = testFrame({
        apiType: 'content',
        options: {
          formats: ['html', 'mobiledoc', 'lexical', 'plaintext'],
          context: {},
        },
        data: {
          status: 'all',
          page: false,
        },
      });

      serializers.input.pages.read(apiConfig, frame);
      assert(!frame.options.formats.includes('mobiledoc'));
      assert(!frame.options.formats.includes('lexical'));
      assert(frame.options.formats.includes('html'));
      assert(frame.options.formats.includes('plaintext'));
    });
  });

  it('tags relation is stripped of unknown properties', function () {
    const apiConfig = {};

    const frame = testFrame({
      options: {},
      data: {
        pages: [
          {
            id: 'id1',
            tags: [{ slug: 'slug1', name: 'hey', parent: null }, { slug: 'slug2' }],
          },
        ],
      },
    });

    serializers.input.pages.edit(apiConfig, frame);
    assert.deepEqual(frame.data.pages[0].tags, [{ slug: 'slug1', name: 'hey' }, { slug: 'slug2' }]);
  });

  // JSDOM require is sometimes very slow on CI causing random timeouts
  it('throws error if HTML conversion fails', { timeout: 4000 }, function () {
    const frame = testFrame({
      options: {
        source: 'html',
      },
      data: {
        pages: [
          {
            id: 'id1',
            html: {
              toString() {
                throw new Error('Some error');
              },
            },
          },
        ],
      },
    });

    assert.throws(() => {
      serializers.input.pages.edit({}, frame);
    }, /Failed to convert HTML to Lexical/);
  });

  describe('Ensure relations format', function () {
    it('relations is array of objects', function () {
      const apiConfig = {};

      const frame = testFrame({
        apiType: 'content',
        options: {},
        data: {
          pages: [
            {
              id: 'id1',
              authors: [{ id: 'id' }],
              tags: [{ slug: 'slug1', name: 'hey' }, { slug: 'slug2' }],
            },
          ],
        },
      });

      serializers.input.pages.edit(apiConfig, frame);

      assert.deepEqual(frame.data.pages[0].authors, [{ id: 'id' }]);
      assert.deepEqual(frame.data.pages[0].tags, [
        { slug: 'slug1', name: 'hey' },
        { slug: 'slug2' },
      ]);
    });

    it('authors is array of strings', function () {
      const apiConfig = {};

      const frame = testFrame({
        apiType: 'content',
        options: {},
        data: {
          pages: [
            {
              id: 'id1',
              authors: ['email1', 'email2'],
              tags: ['name1', 'name2'],
            },
          ],
        },
      });

      serializers.input.pages.edit(apiConfig, frame);

      assert.deepEqual(frame.data.pages[0].authors, [{ email: 'email1' }, { email: 'email2' }]);
      assert.deepEqual(frame.data.pages[0].tags, [{ name: 'name1' }, { name: 'name2' }]);
    });
  });

  describe('copy', function () {
    it('adds default formats if no formats are specified', function () {
      const frame = testFrame({
        options: {},
      });

      serializers.input.pages.copy({}, frame);

      assert.equal(frame.options.formats, 'mobiledoc,lexical');
    });

    it('adds default relations if no relations are specified', function () {
      const frame = testFrame({
        options: {},
      });

      serializers.input.pages.copy({}, frame);

      assert.deepEqual(frame.options.withRelated, [
        'tags',
        'authors',
        'authors.roles',
        'tiers',
        'count.signups',
        'count.paid_conversions',
      ]);
    });
  });
});
