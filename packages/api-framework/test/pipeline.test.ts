import * as errors from '@tryghost/errors';
import assert from 'node:assert/strict';
import sinon from 'sinon';
import type { SinonStub } from 'sinon';
import * as shared from '../src/index.ts';

describe('Pipeline', function () {
  let validationInputStub: SinonStub;
  let serialisationInputStub: SinonStub;
  let serialisationOutputStub: SinonStub;
  let permissionsStub: SinonStub;
  let queryStub: SinonStub;
  afterEach(function () {
    sinon.restore();
  });

  describe('stages', function () {
    describe('validation', function () {
      describe('input', function () {
        let validatorsInputStub: SinonStub;

        beforeEach(function () {
          validatorsInputStub = sinon.stub(shared.validators.handle, 'input').resolves();
        });

        it('do it yourself', function () {
          const apiUtils = {};
          const apiConfig = { docName: '', method: '' };
          const apiImpl = {
            validation: sinon.stub().resolves('response'),
          };
          const frame = new shared.Frame();

          return shared.pipeline.STAGES.validation
            .input(apiUtils, apiConfig, apiImpl, frame)
            .then((response) => {
              assert.equal(response, 'response');

              assert.equal(apiImpl.validation.calledOnce, true);
              assert.equal(validatorsInputStub.called, false);
            });
        });

        it('default', function () {
          const apiUtils = {
            validators: {
              input: {
                posts: {},
              },
            },
          };
          const apiConfig = {
            docName: 'posts',
          };
          const apiImpl = {
            options: ['include'],
            validation: {
              options: {
                include: {
                  required: true,
                },
              },
            },
          };
          const frame = new shared.Frame();

          return shared.pipeline.STAGES.validation
            .input(apiUtils, apiConfig, apiImpl, frame)
            .then(() => {
              assert.equal(validatorsInputStub.calledOnce, true);
              assert.equal(
                validatorsInputStub.calledWith(
                  {
                    docName: 'posts',
                    options: {
                      include: {
                        required: true,
                      },
                    },
                  },
                  {
                    posts: {},
                  },
                  frame,
                ),
                true,
              );
            });
        });
      });
    });

    describe('serialisation', function () {
      it('input calls shared serializer input handler', function () {
        const serializersInputStub = sinon.stub(shared.serializers.handle, 'input').resolves();

        const apiUtils = { serializers: { input: { posts: {} } } };
        const apiConfig = { docName: 'posts', method: 'browse' };
        const apiImpl = { data: ['id'] };
        const frame = new shared.Frame();

        return shared.pipeline.STAGES.serialisation
          .input(apiUtils, apiConfig, apiImpl, frame)
          .then(() => {
            assert.equal(serializersInputStub.calledOnce, true);
            assert.deepEqual(serializersInputStub.firstCall.firstArg, {
              data: ['id'],
              docName: 'posts',
              method: 'browse',
            });
          });
      });

      it('output calls shared serializer output handler', function () {
        const serializersOutputStub = sinon.stub(shared.serializers.handle, 'output').resolves();

        const apiUtils = { serializers: { output: { posts: {} } } };
        const apiConfig = { docName: 'posts', method: 'browse' };
        const apiImpl = {};
        const frame = new shared.Frame();
        const response = [{ id: '1' }];

        return shared.pipeline.STAGES.serialisation
          .output(response, apiUtils, apiConfig, apiImpl, frame)
          .then(() => {
            assert.equal(
              serializersOutputStub.calledOnceWithExactly(
                response,
                apiConfig,
                apiUtils.serializers.output,
                frame,
              ),
              true,
            );
          });
      });
    });

    describe('permissions', function () {
      let apiUtils = createApiUtils();

      function createApiUtils() {
        return { permissions: { handle: sinon.stub().resolves() } };
      }

      beforeEach(function () {
        apiUtils = createApiUtils();
      });

      it('key is missing', function () {
        const apiConfig = { docName: '', method: '' };
        const apiImpl = {};
        const frame = new shared.Frame();

        return shared.pipeline.STAGES.permissions(apiUtils, apiConfig, apiImpl, frame)
          .then(Promise.reject)
          .catch((err) => {
            assert.equal(err instanceof errors.IncorrectUsageError, true);
            assert.equal(apiUtils.permissions.handle.called, false);
          });
      });

      it('do it yourself', function () {
        const apiConfig = { docName: '', method: '' };
        const apiImpl = {
          permissions: sinon.stub().resolves('lol'),
        };
        const frame = new shared.Frame();

        return shared.pipeline.STAGES.permissions(apiUtils, apiConfig, apiImpl, frame).then(
          (response) => {
            assert.equal(response, 'lol');
            assert.equal(apiImpl.permissions.calledOnce, true);
            assert.equal(apiUtils.permissions.handle.called, false);
          },
        );
      });

      it('skip stage', function () {
        const apiConfig = { docName: '', method: '' };
        const apiImpl = {
          permissions: false,
        };
        const frame = new shared.Frame();

        return shared.pipeline.STAGES.permissions(apiUtils, apiConfig, apiImpl, frame).then(() => {
          assert.equal(apiUtils.permissions.handle.called, false);
        });
      });

      it('waits for the unchecked handler before a method that checks for itself', async function () {
        let finishUnchecked = () => {};
        const unchecked = new Promise<void>((resolve) => {
          finishUnchecked = resolve;
        });
        const utils = {
          permissions: {
            handle: sinon.stub().resolves(),
            handleUnchecked: sinon.stub().returns(unchecked),
          },
        };
        const apiConfig = { docName: 'posts', method: 'browse' };
        const apiImpl = { permissions: sinon.stub().resolves() };
        const frame = new shared.Frame();

        const stage = shared.pipeline.STAGES.permissions(utils, apiConfig, apiImpl, frame);
        await new Promise((resolve) => {
          setImmediate(resolve);
        });

        assert.equal(utils.permissions.handleUnchecked.calledWith(apiConfig, frame), true);
        assert.equal(apiImpl.permissions.called, false);

        finishUnchecked();
        await stage;

        assert.equal(apiImpl.permissions.calledOnceWith(frame), true);
      });

      it('runs the unchecked handler for a method with no permission check', async function () {
        const utils = {
          permissions: {
            handle: sinon.stub().resolves(),
            handleUnchecked: sinon.stub().resolves(),
          },
        };
        const apiConfig = { docName: 'posts', method: 'browse' };
        const frame = new shared.Frame();

        await shared.pipeline.STAGES.permissions(utils, apiConfig, { permissions: false }, frame);

        assert.equal(utils.permissions.handleUnchecked.calledOnceWith(apiConfig, frame), true);
      });

      it('stops before the method when the unchecked handler refuses', async function () {
        const refusal = new errors.NoPermissionError();
        const utils = {
          permissions: {
            handle: sinon.stub().resolves(),
            handleUnchecked: sinon.stub().rejects(refusal),
          },
        };
        const apiImpl = { permissions: sinon.stub().resolves() };

        await assert.rejects(
          shared.pipeline.STAGES.permissions(
            utils,
            { docName: 'posts', method: 'browse' },
            apiImpl,
            new shared.Frame(),
          ),
          refusal,
        );
        assert.equal(apiImpl.permissions.called, false);
      });

      it("doesn't run the unchecked handler for a standard permission check", async function () {
        const utils = {
          permissions: {
            handle: sinon.stub().resolves(),
            handleUnchecked: sinon.stub().resolves(),
          },
        };
        const frame = new shared.Frame();

        await shared.pipeline.STAGES.permissions(
          utils,
          { docName: 'posts', method: 'browse' },
          { permissions: true },
          frame,
        );

        assert.equal(utils.permissions.handleUnchecked.called, false);
        assert.equal(utils.permissions.handle.calledOnce, true);
      });

      it('default', function () {
        const apiConfig = { docName: '', method: '' };
        const apiImpl = {
          permissions: true,
        };
        const frame = new shared.Frame();

        return shared.pipeline.STAGES.permissions(apiUtils, apiConfig, apiImpl, frame).then(() => {
          assert.equal(apiUtils.permissions.handle.calledOnce, true);
        });
      });

      it('rejects when the permissions handler is missing', async function () {
        const apiConfig = { docName: '', method: '' };
        const apiImpl = { permissions: true };
        const frame = new shared.Frame();

        await assert.rejects(
          shared.pipeline.STAGES.permissions({}, apiConfig, apiImpl, frame),
          errors.IncorrectUsageError,
        );
      });

      it('with permission config', function () {
        const apiConfig = {
          docName: 'posts',
        };
        const apiImpl = {
          permissions: {
            unsafeAttrs: ['test'],
          },
        };
        const frame = new shared.Frame();

        return shared.pipeline.STAGES.permissions(apiUtils, apiConfig, apiImpl, frame).then(() => {
          assert.equal(apiUtils.permissions.handle.calledOnce, true);
          assert.equal(
            apiUtils.permissions.handle.calledWith(
              {
                bodyName: 'posts',
                docName: 'posts',
                unsafeAttrs: ['test'],
              },
              frame,
            ),
            true,
          );
        });
      });

      it("keeps the controller's docName as bodyName when the check names another", async function () {
        const handle = sinon.stub().resolves();
        const frame = new shared.Frame();

        await shared.pipeline.STAGES.permissions(
          { permissions: { handle } },
          { docName: 'pages', method: 'edit' },
          { permissions: { docName: 'posts', unsafeAttrs: ['test'] } },
          frame,
        );

        sinon.assert.calledOnceWithExactly(
          handle,
          { bodyName: 'pages', docName: 'posts', method: 'edit', unsafeAttrs: ['test'] },
          frame,
        );
      });

      it('runs permission before hook', function () {
        const before = sinon.stub().resolves();
        const apiConfig = { docName: '', method: '' };
        const apiImpl = {
          permissions: {
            before,
          },
        };
        const frame = new shared.Frame();

        return shared.pipeline.STAGES.permissions(apiUtils, apiConfig, apiImpl, frame).then(() => {
          assert.equal(before.calledOnceWithExactly(frame), true);
          assert.equal(apiUtils.permissions.handle.calledOnce, true);
        });
      });
    });

    describe('filter', function () {
      it('rejects a method with filter transforms when nothing prepares the filter', async function () {
        await assert.rejects(
          shared.pipeline.STAGES.filter(
            {},
            {},
            { filterTransforms: () => ({}) },
            new shared.Frame(),
          ),
          errors.IncorrectUsageError,
        );
      });
    });

    describe('query', function () {
      it('throws when query method is missing', function () {
        return shared.pipeline.STAGES.query({}, {}, {}, new shared.Frame())
          .then(Promise.reject)
          .catch((err) => {
            assert.equal(err instanceof errors.IncorrectUsageError, true);
          });
      });

      it('runs query when configured', function () {
        const query = sinon.stub().resolves('result');
        const frame = new shared.Frame();
        return shared.pipeline.STAGES.query({}, {}, { query }, frame).then((result) => {
          assert.equal(result, 'result');
          assert.equal(query.calledOnceWithExactly(frame), true);
        });
      });
    });
  });

  describe('pipeline', function () {
    beforeEach(function () {
      validationInputStub = sinon.stub(shared.pipeline.STAGES.validation, 'input');
      serialisationInputStub = sinon.stub(shared.pipeline.STAGES.serialisation, 'input');
      serialisationOutputStub = sinon.stub(shared.pipeline.STAGES.serialisation, 'output');
      permissionsStub = sinon.stub(shared.pipeline.STAGES, 'permissions');
      queryStub = sinon.stub(shared.pipeline.STAGES, 'query');
    });

    it('ensure we receive a callable api controller fn', function () {
      const apiController = {
        add: {},
        browse: {},
      };

      const apiUtils = {};

      const result = shared.pipeline(apiController, apiUtils);
      assert.equal(typeof result, 'object');

      assert.ok(result.add);
      assert.ok(result.browse);
      assert.equal(typeof result.add, 'function');
      assert.equal(typeof result.browse, 'function');
    });

    it('call api controller fn', function () {
      const apiController = {
        add: {},
      };

      const apiUtils = {};
      const result = shared.pipeline(apiController, apiUtils);

      validationInputStub.resolves();
      serialisationInputStub.resolves();
      permissionsStub.resolves();
      queryStub.resolves('response');
      serialisationOutputStub.callsFake(
        function (response, _apiUtils, _apiConfig, _apiImpl, frame) {
          frame.response = response;
        },
      );

      return result.add().then((response) => {
        assert.equal(response, 'response');

        assert.equal(validationInputStub.calledOnce, true);
        assert.equal(serialisationInputStub.calledOnce, true);
        assert.equal(permissionsStub.calledOnce, true);
        assert.equal(queryStub.calledOnce, true);
        assert.equal(serialisationOutputStub.calledOnce, true);
      });
    });

    it('supports data and options arguments', function () {
      const apiController = {
        docName: 'posts',
        add: {
          headers: {},
          permissions: true,
          query: sinon.stub().resolves('response'),
        },
      };

      const apiUtils = {};
      const result = shared.pipeline(apiController, apiUtils);

      validationInputStub.resolves();
      serialisationInputStub.resolves();
      permissionsStub.resolves();
      queryStub.resolves('response');
      serialisationOutputStub.callsFake(
        function (response, _apiUtils, _apiConfig, _apiImpl, frame) {
          frame.response = response;
        },
      );

      return result.add({ posts: [{ title: 't' }] }, { context: { internal: true } }).then(() => {
        const frame = validationInputStub.firstCall.args[3];
        assert.ok(frame instanceof shared.Frame);
        assert.deepEqual(frame.data, { posts: [{ title: 't' }] });
        assert.deepEqual(frame.options.context, { internal: true });
      });
    });

    it('supports single undefined argument by defaulting options', function () {
      const apiController = {
        docName: 'posts',
        add: {
          headers: {},
          permissions: true,
          query: sinon.stub().resolves('response'),
        },
      };

      const apiUtils = {};
      const result = shared.pipeline(apiController, apiUtils);

      validationInputStub.resolves();
      serialisationInputStub.resolves();
      permissionsStub.resolves();
      queryStub.resolves('response');
      serialisationOutputStub.callsFake(
        function (response, _apiUtils, _apiConfig, _apiImpl, frame) {
          frame.response = response;
        },
      );

      return result.add(undefined).then(() => {
        const frame = validationInputStub.firstCall.args[3];
        assert.ok(frame instanceof shared.Frame);
        assert.deepEqual(frame.options.context, {});
      });
    });

    it('api controller is fn, not config', function () {
      const apiController = {
        add() {
          return Promise.resolve('response');
        },
      };

      const apiUtils = {};
      const result = shared.pipeline(apiController, apiUtils);

      return result.add().then((response) => {
        assert.equal(response, 'response');

        assert.equal(validationInputStub.called, false);
        assert.equal(serialisationInputStub.called, false);
        assert.equal(permissionsStub.called, false);
        assert.equal(queryStub.called, false);
        assert.equal(serialisationOutputStub.called, false);
      });
    });

    it('runs an api controller fn only once handleUnchecked allows it', async function () {
      const refusal = new errors.NoPermissionError();
      const add = sinon.stub().resolves('response');
      const handleUnchecked = sinon.stub().rejects(refusal);
      const result = shared.pipeline(
        { docName: 'posts', add },
        { permissions: { handle: sinon.stub().resolves(), handleUnchecked } },
      );

      await assert.rejects(result.add({ context: { principal: { kind: 'app' } } }), refusal);
      assert.equal(add.called, false);

      handleUnchecked.resolves();
      assert.equal(await result.add({ context: {} }), 'response');
      const frame = add.firstCall.args[0];
      assert.equal(handleUnchecked.calledWith({ docName: 'posts', method: 'add' }, frame), true);
    });

    it('uses existing frame instance and generateCacheKeyData', async function () {
      const apiController = {
        browse: {
          headers: {},
          permissions: true,
          generateCacheKeyData: sinon.stub().resolves({ custom: 'key' }),
          query: sinon.stub().resolves('response'),
        },
      };

      const apiUtils = {};
      const result = shared.pipeline(apiController, apiUtils, 'content');
      const frame = new shared.Frame();

      validationInputStub.resolves();
      serialisationInputStub.resolves();
      permissionsStub.resolves();
      queryStub.resolves('response');
      serialisationOutputStub.callsFake(
        function (response, _apiUtils, _apiConfig, _apiImpl, frameArg) {
          frameArg.response = response;
        },
      );

      const response = await result.browse(frame);

      assert.equal(response, 'response');
      assert.equal(apiController.browse.generateCacheKeyData.calledOnceWithExactly(frame), true);
      assert.equal(frame.apiType, 'content');
      assert.equal(frame.docName, undefined);
      assert.equal(frame.method, 'browse');
    });

    it('returns cached controller wrapper for same controller object', function () {
      const apiController = {
        docName: 'posts',
        browse: {
          headers: {},
          permissions: true,
          query: sinon.stub().resolves('response'),
        },
      };

      const first = shared.pipeline(apiController, {});
      const second = shared.pipeline(apiController, {});

      assert.equal(first, second);
    });

    it('refuses a filter that cannot be turned into text', async function () {
      const result = shared.pipeline({ browse: { options: ['filter'] } }, {});

      await assert.rejects(result.browse({ filter: { toString: 'x' } }), errors.ValidationError);
    });

    it('hands prepareFilter the filter that custom validation leaves', async function () {
      let received: unknown;
      const result = shared.pipeline(
        {
          browse: {
            options: ['filter'],
            validation(frame: shared.Frame) {
              frame.options.filter = 'status:published';
            },
          },
        },
        {
          prepareFilter(_transforms: unknown, _frame: shared.Frame, texts: unknown) {
            received = texts;
          },
        },
      );

      validationInputStub.callThrough();
      serialisationInputStub.resolves();
      permissionsStub.resolves();
      queryStub.resolves();

      await result.browse({ filter: 'status:draft' });
      assert.deepEqual(received, ['status:published']);
    });

    const handed: Array<[string, unknown, unknown]> = [
      ['no filter', undefined, null],
      ['a null filter', null, null],
      ['empty filter text', '', null],
      ['an empty list', [], null],
      ['one filter text', 'tag:news', ['tag:news']],
      ['a list of filter texts', ['tag:news', 'tag:sport'], ['tag:news', 'tag:sport']],
    ];

    for (const [name, filter, texts] of handed) {
      it(`hands prepareFilter ${name} as ${JSON.stringify(texts)}`, async function () {
        let received: unknown;
        const result = shared.pipeline(
          { browse: { options: ['filter'] } },
          {
            prepareFilter(_transforms: unknown, _frame: shared.Frame, handedTexts: unknown) {
              received = handedTexts;
            },
          },
        );

        validationInputStub.resolves();
        serialisationInputStub.resolves();
        permissionsStub.resolves();
        queryStub.resolves();

        await result.browse({ filter });
        assert.deepEqual(received, texts);
      });
    }
  });

  describe('caching', function () {
    beforeEach(function () {
      validationInputStub = sinon.stub(shared.pipeline.STAGES.validation, 'input');
      serialisationInputStub = sinon.stub(shared.pipeline.STAGES.serialisation, 'input');
      serialisationOutputStub = sinon.stub(shared.pipeline.STAGES.serialisation, 'output');
      permissionsStub = sinon.stub(shared.pipeline.STAGES, 'permissions');
      queryStub = sinon.stub(shared.pipeline.STAGES, 'query');
    });

    it('hands the pipeline the cache instance itself, not a copy', async function () {
      // A cloned adapter loses its private-field brands - lodash rebuilds an
      // instance as Object.create(prototype) plus own enumerable properties - so
      // one that keeps its state in a #field throws on first use. A copy would
      // also never see the reset() a service calls to invalidate.
      class PrivateFieldCache {
        #store = new Map<string, unknown>();

        get(key: string) {
          return this.#store.get(key);
        }

        set(key: string, value: unknown) {
          this.#store.set(key, value);
        }

        reset() {
          this.#store.clear();
        }
      }

      const cache = new PrivateFieldCache();
      const result = shared.pipeline({ browse: { cache } }, {});

      validationInputStub.resolves();
      serialisationInputStub.resolves();
      permissionsStub.resolves();
      queryStub.resolves('response');
      serialisationOutputStub.callsFake(
        function (response, _apiUtils, _apiConfig, _apiImpl, frame) {
          frame.response = response;
        },
      );

      assert.equal(await result.browse(), 'response');
      // Second call is served from the cache rather than the query stage.
      assert.equal(await result.browse(), 'response');
      assert.equal(queryStub.calledOnce, true);

      // Invalidating through the original instance reaches the cache the
      // pipeline reads, so the next request goes back to the query stage.
      cache.reset();
      assert.equal(await result.browse(), 'response');
      assert.equal(queryStub.calledTwice, true);
    });

    it('should set a cache if configured on endpoint level', async function () {
      const apiController = {
        browse: {
          cache: {
            get: sinon.stub().resolves(null),
            set: sinon.stub().resolves(true),
          },
        },
      };

      const apiUtils = {};
      const result = shared.pipeline(apiController, apiUtils);

      validationInputStub.resolves();
      serialisationInputStub.resolves();
      permissionsStub.resolves();
      queryStub.resolves('response');
      serialisationOutputStub.callsFake(
        function (response, _apiUtils, _apiConfig, _apiImpl, frame) {
          frame.response = response;
        },
      );

      const response = await result.browse();

      assert.equal(response, 'response');

      // request went through all stages
      assert.equal(validationInputStub.calledOnce, true);
      assert.equal(serialisationInputStub.calledOnce, true);
      assert.equal(permissionsStub.calledOnce, true);
      assert.equal(queryStub.calledOnce, true);
      assert.equal(serialisationOutputStub.calledOnce, true);

      // cache was set
      assert.equal(apiController.browse.cache.set.calledOnce, true);
      assert.equal(apiController.browse.cache.set.firstCall.args[1], 'response');
    });

    it('should use cache if configured on endpoint level', async function () {
      const apiController = {
        browse: {
          cache: {
            get: sinon.stub().resolves('CACHED RESPONSE'),
            set: sinon.stub().resolves(true),
          },
        },
      };

      const apiUtils = {};
      const result = shared.pipeline(apiController, apiUtils);

      validationInputStub.resolves();
      serialisationInputStub.resolves();
      permissionsStub.resolves();
      queryStub.resolves('response');
      serialisationOutputStub.callsFake(
        function (response, _apiUtils, _apiConfig, _apiImpl, frame) {
          frame.response = response;
        },
      );

      const response = await result.browse();

      assert.equal(response, 'CACHED RESPONSE');

      // Cache hits still prepare and authorize the request.
      assert.equal(validationInputStub.calledOnce, true);
      assert.equal(serialisationInputStub.calledOnce, true);
      assert.equal(permissionsStub.calledOnce, true);
      assert.equal(queryStub.calledOnce, false);
      assert.equal(serialisationOutputStub.calledOnce, false);

      // cache not set
      assert.equal(apiController.browse.cache.set.calledOnce, false);
    });

    it('caches the response before forReader, and runs forReader on every response', async function () {
      const cached = new Map<string, unknown>();
      const cache = {
        async get(key: string, loader: () => Promise<unknown>) {
          if (!cached.has(key)) {
            cached.set(key, await loader());
          }
          return cached.get(key);
        },
        set: sinon.stub(),
      };
      const forReader = sinon.fake(
        (response: unknown, _apiConfig: unknown, frame: shared.Frame) => ({
          response,
          reader: (frame.options.context?.principal as { kind: string }).kind,
        }),
      );
      const result = shared.pipeline(
        { docName: 'posts', browse: { cache } },
        { serializers: { output: { all: { forReader } } } },
      );

      validationInputStub.resolves();
      serialisationInputStub.resolves();
      permissionsStub.resolves();
      queryStub.resolves('response');
      serialisationOutputStub.callsFake(
        function (response, _apiUtils, _apiConfig, _apiImpl, frame) {
          frame.response = response;
        },
      );

      const fresh = await result.browse({ context: { principal: { kind: 'user' } } });
      const hit = await result.browse({ context: { principal: { kind: 'app' } } });

      assert.deepEqual([...cached.values()], ['response']);
      assert.deepEqual(fresh, { response: 'response', reader: 'user' });
      assert.deepEqual(hit, { response: 'response', reader: 'app' });
      assert.equal(queryStub.calledOnce, true);
    });

    it.each(['Editor', 'Author', 'Contributor'])(
      'denies %s access to a response cached by an Owner',
      async function (role) {
        permissionsStub.restore();
        const store = new Map<string, unknown>();
        const cache = {
          get: sinon.spy((key: string) => store.get(key)),
          set: sinon.spy((key: string, value: unknown) => store.set(key, value)),
        };
        const result = shared.pipeline(
          {
            docName: 'stats',
            browse: {
              cache,
              generateCacheKeyData: () => ({ method: 'mrr' }),
              permissions: { docName: 'members', method: 'browse' },
            },
          },
          {
            permissions: {
              handle(config, frame) {
                assert.equal(config.docName, 'members');
                assert.equal(config.method, 'browse');
                if (frame.options.context?.role !== 'Owner') {
                  throw new errors.NoPermissionError();
                }
              },
            },
          },
        );
        const revenue = { stats: [{ mrr: 1000 }] };
        queryStub.resolves(revenue);
        serialisationOutputStub.callsFake((response, _utils, _config, _impl, frame) => {
          frame.response = response;
        });

        assert.deepEqual(await result.browse({ context: { role: 'Owner' } }), revenue);
        await assert.rejects(result.browse({ context: { role } }), errors.NoPermissionError);
        assert.equal(cache.get.callCount, 1, 'denied requests must not reach the cache');
        assert.equal(cache.set.callCount, 1);
        assert.deepEqual(await result.browse({ context: { role: 'Owner' } }), revenue);
        assert.equal(queryStub.callCount, 1, 'authorized requests can reuse the response');
      },
    );

    it('prepares and authorizes once when the cache invokes its loader', async function () {
      const cache = {
        async get(_key: string, loader: () => Promise<unknown>) {
          return loader();
        },
        set: sinon.stub(),
      };
      const result = shared.pipeline({ browse: { cache } }, {});
      queryStub.resolves('response');
      serialisationOutputStub.callsFake((response, _utils, _config, _impl, frame) => {
        frame.response = response;
      });

      assert.equal(await result.browse(), 'response');
      sinon.assert.callOrder(
        validationInputStub,
        serialisationInputStub,
        permissionsStub,
        queryStub,
      );
      assert.equal(validationInputStub.callCount, 1);
      assert.equal(serialisationInputStub.callCount, 1);
      assert.equal(permissionsStub.callCount, 1);
      assert.equal(queryStub.callCount, 1);
    });

    it('waits for authorization before reading a cached response', async function () {
      let deny!: (error: Error) => void;
      permissionsStub.returns(
        new Promise((_resolve, reject) => {
          deny = reject;
        }),
      );
      const cache = {
        get: sinon.stub().resolves('private response'),
        set: sinon.stub(),
      };
      const result = shared.pipeline({ browse: { cache } }, {});
      const request = result.browse();
      const rejected = assert.rejects(request, errors.NoPermissionError);

      await new Promise<void>((resolve) => {
        setImmediate(resolve);
      });
      assert.equal(permissionsStub.calledOnce, true);
      assert.equal(cache.get.called, false);
      deny(new errors.NoPermissionError());
      await rejected;
      assert.equal(cache.get.called, false);
      assert.equal(queryStub.called, false);
    });

    it('leaves the principal out of the default cache key', async function () {
      const cache = {
        get: sinon.stub().resolves(null),
        set: sinon.stub().resolves(true),
      };
      const result = shared.pipeline({ browse: { cache } }, {});

      validationInputStub.resolves();
      serialisationInputStub.resolves();
      permissionsStub.resolves();
      queryStub.resolves('response');

      const principal = (session: string) => ({
        kind: 'user',
        user: { id: '1', email: 'owner@example.com' },
        session: { id: session },
      });
      await result.browse({ context: { user: '1', principal: principal('a') } });
      await result.browse({ context: { user: '1', principal: principal('b') } });

      const firstKey = cache.get.firstCall.args[0];
      assert.equal(cache.get.secondCall.args[0], firstKey);
      assert.deepEqual(JSON.parse(firstKey).context, { user: '1' });
    });

    it('caches in-process filters that read as different text apart', async function () {
      const store = new Map<string, unknown>();
      const cache = {
        get: (key: string) => store.get(key),
        set: (key: string, value: unknown) => {
          store.set(key, value);
        },
      };
      const result = shared.pipeline({ browse: { options: ['filter'], cache } }, {});

      validationInputStub.resolves();
      serialisationInputStub.resolves();
      permissionsStub.resolves();
      queryStub.callsFake((_apiUtils, _apiConfig, _apiImpl, frame) => frame.options.filter);
      serialisationOutputStub.callsFake(
        function (response, _apiUtils, _apiConfig, _apiImpl, frame) {
          frame.response = response;
        },
      );

      const browse = (text: string) => result.browse({ filter: { toString: () => text } });
      assert.equal(await browse('tag:news'), 'tag:news');
      assert.equal(await browse('tag:sport'), 'tag:sport');
    });

    it('produces distinct cache keys when cacheKeyData objects differ only in nested fields', async function () {
      const cache = {
        get: sinon.stub().resolves(null),
        set: sinon.stub().resolves(true),
      };

      const apiController = {
        browse: {
          cache,
          generateCacheKeyData: sinon.stub(),
        },
      };

      const apiUtils = {};
      const result = shared.pipeline(apiController, apiUtils);

      validationInputStub.resolves();
      serialisationInputStub.resolves();
      permissionsStub.resolves();
      queryStub.resolves('response');
      serialisationOutputStub.callsFake(
        function (response, _apiUtils, _apiConfig, _apiImpl, frame) {
          frame.response = response;
        },
      );

      // Two requests that share every top-level key but differ deep inside
      // a nested object must not collide. Top-level keys are identical on
      // purpose — that is what the replacer-array form silently dropped.
      apiController.browse.generateCacheKeyData.onFirstCall().resolves({
        options: { filter: 'status:published', limit: 15 },
        auth: { free: true, tiers: [] },
        method: 'browse',
      });
      apiController.browse.generateCacheKeyData.onSecondCall().resolves({
        options: { filter: 'status:published', limit: 15 },
        auth: { free: false, tiers: ['gold'] },
        method: 'browse',
      });

      await result.browse();
      await result.browse();

      const firstKey = cache.get.firstCall.args[0];
      const secondKey = cache.get.secondCall.args[0];

      assert.notEqual(
        firstKey,
        secondKey,
        'nested-field differences must produce distinct cache keys',
      );
    });

    it('produces identical cache keys when cacheKeyData objects are reordered at any depth', async function () {
      const cache = {
        get: sinon.stub().resolves(null),
        set: sinon.stub().resolves(true),
      };

      const apiController = {
        browse: {
          cache,
          generateCacheKeyData: sinon.stub(),
        },
      };

      const apiUtils = {};
      const result = shared.pipeline(apiController, apiUtils);

      validationInputStub.resolves();
      serialisationInputStub.resolves();
      permissionsStub.resolves();
      queryStub.resolves('response');
      serialisationOutputStub.callsFake(
        function (response, _apiUtils, _apiConfig, _apiImpl, frame) {
          frame.response = response;
        },
      );

      // Same logical payload, keys inserted in different orders at every
      // depth (top-level, options, auth, and an object nested inside an
      // array). Insertion order must not affect the cache key.
      apiController.browse.generateCacheKeyData.onFirstCall().resolves({
        options: { filter: 'status:published', limit: 15 },
        auth: { free: false, tiers: [{ slug: 'gold', order: 1 }] },
        method: 'browse',
      });
      apiController.browse.generateCacheKeyData.onSecondCall().resolves({
        method: 'browse',
        auth: { tiers: [{ order: 1, slug: 'gold' }], free: false },
        options: { limit: 15, filter: 'status:published' },
      });

      await result.browse();
      await result.browse();

      const firstKey = cache.get.firstCall.args[0];
      const secondKey = cache.get.secondCall.args[0];

      assert.equal(firstKey, secondKey, 'key insertion order must not affect the cache key');
    });
  });
});
