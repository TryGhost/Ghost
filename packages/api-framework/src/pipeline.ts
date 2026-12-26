import createDebug from '@tryghost/debug';
import errors from '@tryghost/errors';
import promiseUtils from '@tryghost/promise';
import _ from 'lodash';
import Frame, { withoutPrincipal } from './frame.ts';
import type { Dictionary, FrameConfiguration } from './frame.ts';
import type { MethodSchemas, SchemaControllerMethod } from './define-method.ts';
import parseRequest from './parse-request.ts';
import serializers from './serializers/index.ts';
import parseSharedOptions, { type FilterTexts, filterTextsOf } from './shared-options.ts';
import validators from './validators/index.ts';

const debug = createDebug('pipeline');
const { IncorrectUsageError } = errors;
type AsyncResult = unknown | Promise<unknown>;
export interface ApiConfiguration extends FrameConfiguration, Dictionary {
  docName?: string;
  method?: string;
}

interface Cache {
  get(key: string, loader: () => Promise<unknown>): AsyncResult;
  set(key: string, value: unknown): AsyncResult;
}

interface PermissionConfiguration<TFrame extends Frame = Frame> extends Dictionary {
  before?: (frame: TFrame) => AsyncResult;
}

export interface ControllerMethod<TFrame extends Frame = Frame> {
  schema?: MethodSchemas;
  cache?: Cache;
  data?: FrameConfiguration['data'];
  filterTransforms?: unknown;
  generateCacheKeyData?: (frame: TFrame) => AsyncResult;
  headers?: Dictionary;
  options?: FrameConfiguration['options'];
  permissions?: boolean | PermissionConfiguration<TFrame> | ((frame: TFrame) => AsyncResult);
  query?: (frame: TFrame) => AsyncResult;
  response?: { format: string | (() => string | PromiseLike<string>) };
  statusCode?: number | ((result: unknown) => number);
  validation?: Dictionary | ((frame: TFrame) => AsyncResult);
}

type ControllerCall = (
  dataOrOptions?: Dictionary | Frame,
  options?: Dictionary | Frame,
) => Promise<unknown>;
type ControllerHandler = ControllerMethod & ControllerCall;

export type ControllerFrameMap = Record<string, Frame>;

export type Controller<TFrames extends ControllerFrameMap = ControllerFrameMap> = {
  docName?: string;
} & (string extends keyof TFrames
  ? Record<string, ControllerMethod | string | undefined>
  : { [TMethod in keyof TFrames]: ControllerMethod<TFrames[TMethod]> });
interface ApiUtils {
  prepareFilter?(transforms: unknown, frame: Frame, texts: FilterTexts | null): AsyncResult;
  permissions?: {
    handle(config: Dictionary, frame: Frame): AsyncResult;
    /**
     * Runs before a method whose `permissions` is `false` or its own function, or one written as a
     * single function, which `handle` never sees; a rejection stops the method
     */
    handleUnchecked?(config: ApiConfiguration, frame: Frame): AsyncResult;
  };
  serializers?: { input?: Dictionary; output?: Dictionary };
  validators?: { input?: Dictionary };
}

type ForReader = (response: unknown, apiConfig: ApiConfiguration, frame: Frame) => unknown;

// Replacer for JSON.stringify that returns every plain object with its keys
// sorted, so the serialized output is deterministic at every depth. Unlike an
// array replacer — which acts as a recursive key whitelist and silently drops
// any key not present in the top-level list — this preserves all nested keys.
function sortKeysReplacer(_key: string, value: unknown) {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const sorted: Dictionary = {};
    const record = value as Dictionary;
    for (const k of Object.keys(record).sort()) {
      sorted[k] = record[k];
    }
    return sorted;
  }
  return value;
}

function schemaCacheKeyReplacer(key: string, value: unknown) {
  if (
    typeof value === 'bigint' ||
    typeof value === 'function' ||
    typeof value === 'symbol' ||
    (value && typeof value === 'object' && !Array.isArray(value) && !_.isPlainObject(value))
  ) {
    throw new IncorrectUsageError({
      message:
        'Schema cache keys must be JSON-compatible. Use generateCacheKeyData to serialize non-JSON values.',
    });
  }
  return sortKeysReplacer(key, value);
}

const STAGES = {
  validation: {
    /**
     * @description Input validation.
     *
     * We call the shared validator which runs the request through:
     *
     * 1. Shared validator
     * 2. Custom API validators
     *
     * @param {Object} apiUtils - Local utils of target API version.
     * @param {Object} apiConfig - Docname & Method of ctrl.
     * @param {import('@tryghost/api-framework').ControllerMethod} apiImpl -  Controller configuration.
     * @param {import('@tryghost/api-framework').Frame} frame
     * @return {Promise}
     */
    input(
      apiUtils: ApiUtils,
      apiConfig: ApiConfiguration,
      apiImpl: ControllerMethod,
      frame: Frame,
    ) {
      debug('stages: validation');
      const tasks = [];

      // CASE: do validation completely yourself
      if (typeof apiImpl.validation === 'function') {
        debug('validation function call');
        return Promise.resolve(apiImpl.validation(frame));
      }

      tasks.push(function doValidation() {
        return validators.handle.input(
          Object.assign({}, apiConfig, apiImpl.validation),
          apiUtils.validators?.input ?? {},
          frame,
        );
      });

      return promiseUtils.sequence(tasks);
    },
  },

  filter(
    apiUtils: ApiUtils,
    _apiConfig: ApiConfiguration,
    apiImpl: ControllerMethod,
    frame: Frame,
  ) {
    debug('stages: filter');
    if (!apiUtils.prepareFilter) {
      return apiImpl.filterTransforms
        ? Promise.reject(new IncorrectUsageError())
        : Promise.resolve();
    }
    const texts = filterTextsOf(parseSharedOptions(frame));
    return Promise.resolve(apiUtils.prepareFilter(apiImpl.filterTransforms ?? [], frame, texts));
  },

  serialisation: {
    /**
     * @description Input Serialisation.
     *
     * We call the shared serializer which runs the request through:
     *
     * 1. Shared serializers
     * 2. Custom API serializers
     *
     * @param {Object} apiUtils - Local utils of target API version.
     * @param {Object} apiConfig - Docname & Method of ctrl.
     * @param {import('@tryghost/api-framework').ControllerMethod} apiImpl -  Controller configuration.
     * @param {import('@tryghost/api-framework').Frame} frame
     * @return {Promise}
     */
    input(
      apiUtils: ApiUtils,
      apiConfig: ApiConfiguration,
      apiImpl: ControllerMethod,
      frame: Frame,
    ) {
      debug('stages: input serialisation');
      return serializers.handle.input(
        Object.assign({ data: apiImpl.data }, apiConfig),
        apiUtils.serializers?.input ?? {},
        frame,
      );
    },

    /**
     * @description Output Serialisation.
     *
     * We call the shared serializer which runs the request through:
     *
     * 1. Shared serializers
     * 2. Custom API serializers
     *
     * @param {Object} apiUtils - Local utils of target API version.
     * @param {Object} apiConfig - Docname & Method of ctrl.
     * @param {import('@tryghost/api-framework').ControllerMethod} apiImpl -  Controller configuration.
     * @param {import('@tryghost/api-framework').Frame} frame
     * @return {Promise}
     */
    output(
      response: unknown,
      apiUtils: ApiUtils,
      apiConfig: ApiConfiguration,
      _apiImpl: ControllerMethod,
      frame: Frame,
    ) {
      debug('stages: output serialisation');
      return serializers.handle.output(
        response,
        apiConfig,
        apiUtils.serializers?.output ?? {},
        frame,
      );
    },

    /**
     * Returns the part of a response that the caller may receive, using the output serializers'
     * `all.forReader`. It runs after the response cache, on cached and fresh responses alike, so
     * one cached response serves every caller. It must not change the response it is given, which
     * may be the cached value itself.
     */
    forReader(response: unknown, apiUtils: ApiUtils, apiConfig: ApiConfiguration, frame: Frame) {
      const all = apiUtils.serializers?.output?.all as { forReader?: ForReader } | undefined;
      return all?.forReader ? all.forReader(response, apiConfig, frame) : response;
    },
  },

  /**
   * @description Permissions stage.
   *
   * We call the target API implementation of permissions.
   * Permissions implementation can change across API versions.
   * There is no shared implementation right now.
   *
   * @param {Object} apiUtils - Local utils of target API version.
   * @param {Object} apiConfig - Docname & Method of ctrl.
   * @param {import('@tryghost/api-framework').ControllerMethod} apiImpl -  Controller configuration.
   * @param {import('@tryghost/api-framework').Frame} frame
   * @return {Promise}
   */
  permissions(
    apiUtils: ApiUtils,
    apiConfig: ApiConfiguration,
    apiImpl: ControllerMethod,
    frame: Frame,
  ) {
    debug('stages: permissions');
    const tasks = [];

    // CASE: it's required to put the permission key to avoid security holes
    if (!Object.prototype.hasOwnProperty.call(apiImpl, 'permissions')) {
      return Promise.reject(new IncorrectUsageError());
    }

    const ownCheck = apiImpl.permissions;
    if (typeof ownCheck === 'function' || ownCheck === false) {
      return Promise.resolve(apiUtils.permissions?.handleUnchecked?.(apiConfig, frame)).then(() => {
        // CASE: handle permissions completely yourself
        if (typeof ownCheck === 'function') {
          debug('permissions function call');
          return ownCheck(frame);
        }

        // CASE: skip stage completely
        debug('disabled permissions');
        return undefined;
      });
    }

    const permissionConfig =
      typeof apiImpl.permissions === 'object' ? apiImpl.permissions : undefined;
    if (permissionConfig?.before) {
      tasks.push(function beforePermissions() {
        return permissionConfig.before?.(frame);
      });
    }

    tasks.push(function doPermissions() {
      if (!apiUtils.permissions) {
        return Promise.reject(new IncorrectUsageError());
      }
      // A route's `permissions` can name another docName to check under. The request body stays
      // under the controller's own, which `bodyName` keeps
      return apiUtils.permissions.handle(
        Object.assign({ bodyName: apiConfig.docName }, apiConfig, apiImpl.permissions),
        frame,
      );
    });

    return promiseUtils.sequence(tasks);
  },

  /**
   * @description Execute controller & receive model response.
   *
   * @param {Object} apiUtils - Local utils of target API version.
   * @param {Object} apiConfig - Docname & Method of ctrl.
   * @param {import('@tryghost/api-framework').ControllerMethod} apiImpl -  Controller configuration.
   * @param {import('@tryghost/api-framework').Frame} frame
   * @return {Promise}
   */
  query(
    _apiUtils: ApiUtils,
    _apiConfig: ApiConfiguration,
    apiImpl: ControllerMethod,
    frame: Frame,
  ) {
    debug('stages: query');

    if (!apiImpl.query) {
      return Promise.reject(new IncorrectUsageError());
    }

    return Promise.resolve(apiImpl.query(frame));
  },
};

const controllerMap = new Map<object, Record<string, ControllerHandler>>();
const apiConfigs = new WeakMap<object, Readonly<ApiConfiguration>>();

/** The docName and method of a controller method the pipeline built, or undefined */
export function apiConfigOf(controllerMethod: unknown): Readonly<ApiConfiguration> | undefined {
  return typeof controllerMethod === 'function' ? apiConfigs.get(controllerMethod) : undefined;
}
type PipelineResult<T> = {
  [K in Exclude<keyof T, 'docName'>]: T[K] & ControllerCall;
};

type PipelineController<T> = {
  [K in keyof T]: K extends 'docName'
    ? string | undefined
    : T[K] extends { schema: infer Schemas }
      ? Schemas extends MethodSchemas
        ? SchemaControllerMethod<Schemas>
        : never
      : ControllerMethod;
};

/**
 * @description The pipeline runs the request through all stages (validation, serialisation, permissions).
 *
 * The target API version calls the pipeline and wraps the actual ctrl implementation to be able to
 * run the request through various stages before hitting the controller.
 *
 * The stages are executed in the following order:
 *
 * 1. Input validation - General & schema validation
 * 2. Filter - Reads the `filter` option and applies the method's filter transforms
 * 3. Input serialisation - Modification of incoming data e.g. auto includes, url transformation etc.
 * 4. Permissions - Runs after validation & serialisation because the body structure must be valid (see unsafeAttrs)
 * 5. Controller - Execute the controller implementation & receive model response.
 * 6. Output Serialisation - Output formatting, Deprecations, Extra attributes etc...
 *
 * @param {import('@tryghost/api-framework').Controller} apiController
 * @param {Object} apiUtils - Local utils (validation & serialisation) from target API version
 * @param {String} [apiType] - Content or Admin API access
 * @return {Object}
 */
function pipeline<T extends Controller>(
  apiController: T,
  apiUtils: ApiUtils,
  apiType?: string,
): PipelineResult<T>;
// eslint-disable-next-line no-redeclare -- TypeScript overload for schema-aware controllers.
function pipeline<T extends object>(
  apiController: T & PipelineController<T>,
  apiUtils: ApiUtils,
  apiType?: string,
): PipelineResult<T>;
// eslint-disable-next-line no-redeclare -- Implementation shared by both TypeScript overloads.
function pipeline(
  apiController: Controller,
  apiUtils: ApiUtils,
  apiType?: string,
): Record<string, ControllerHandler> {
  const cachedController = controllerMap.get(apiController);
  if (cachedController) {
    return cachedController;
  }

  const keys = Object.keys(apiController).filter((key) => key !== 'docName');
  const docName = apiController.docName;

  // CASE: api controllers are objects with configuration.
  //       We have to ensure that we expose a functional interface e.g. `api.posts.add` has to be available.
  const result = keys.reduce<Record<string, ControllerHandler>>((obj, method) => {
    // The clone keeps a controller's configuration private to the pipeline, but
    // `schema` and `cache` must retain their instances. Zod schemas contain parser
    // functions and internal state. The cache is a shared adapter, and copying
    // it breaks two things. lodash rebuilds a class instance as
    // `Object.create(prototype)` plus own enumerable properties, so the copy
    // keeps the methods but loses every private-field brand - an adapter holding
    // its state in a `#field` (AdapterCacheMemoryTTL does) throws on first use.
    // And a copy is a different object, so the `reset()` a service calls on
    // `site.changed` would never reach the cache actually serving requests.
    const apiImpl = _.cloneDeepWith(apiController, (value, key) =>
      key === 'cache' || key === 'schema' ? value : undefined,
    )[method] as ControllerMethod;

    Object.freeze(apiImpl.headers);

    const implWrapper = async function ImplWrapper(...args: Array<Dictionary | Frame | undefined>) {
      const apiConfig: ApiConfiguration = { docName, method };
      let options: Dictionary | Frame;
      let data: Dictionary | undefined;
      let frame: Frame;

      if (args.length === 2) {
        data = args[0] as Dictionary;
        options = args[1] ?? {};
      } else if (args.length === 1) {
        options = args[0] || {};
      } else {
        options = {};
      }

      // CASE: http helper already creates it's own frame.
      if (!(options instanceof Frame)) {
        debug(`Internal API request for ${docName}.${method}`);
        frame = new Frame({
          body: data,
          options: _.omit(options, 'context'),
          context: (options.context as Dictionary | undefined) || {},
        });

        frame.configure(
          {
            options: apiImpl.options,
            data: apiImpl.data,
          },
          { deferBodyClone: Boolean(apiImpl.schema) },
        );
      } else {
        frame = options;
      }

      // CASE: api controller *can* be a single function, but it's not recommended to disable the framework.
      // It checks no permission, so it runs only once `handleUnchecked` allows the caller.
      if (typeof apiImpl === 'function') {
        debug('ctrl function call');
        await apiUtils.permissions?.handleUnchecked?.(apiConfig, frame);
        return (apiImpl as ControllerHandler)(frame);
      }

      frame.apiType = apiType;
      frame.docName = docName;
      frame.method = method;

      parseSharedOptions(frame);
      const validatedRequest = apiImpl.schema
        ? await parseRequest(apiImpl.schema, frame)
        : undefined;
      if (apiImpl.schema) {
        // Custom validation receives parsed input, even when the response is cached.
        if (typeof apiImpl.validation === 'function') {
          await apiImpl.validation(frame);
        }
      }

      let cacheKey = '';
      // Legacy hooks also resolve gift access when response caching is disabled.
      if (apiImpl.cache || (!apiImpl.schema && apiImpl.generateCacheKeyData)) {
        const keyOptions = withoutPrincipal(frame.options);
        let cacheKeyData: unknown = validatedRequest
          ? { options: keyOptions, validated: validatedRequest }
          : keyOptions;
        if (apiImpl.generateCacheKeyData) {
          cacheKeyData = await apiImpl.generateCacheKeyData(frame);
        }
        if (apiImpl.cache) {
          cacheKey = JSON.stringify(
            cacheKeyData,
            apiImpl.schema ? schemaCacheKeyReplacer : sortKeysReplacer,
          );
        }
      }

      // A shared response cache must never bypass request authorization. Keep
      // input preparation before permissions, but outside the cache loader so
      // it runs once per request, including cache hits.
      if (!apiImpl.schema) {
        await STAGES.validation.input(apiUtils, apiConfig, apiImpl, frame);
      }
      await STAGES.filter(apiUtils, apiConfig, apiImpl, frame);
      await STAGES.serialisation.input(apiUtils, apiConfig, apiImpl, frame);
      await STAGES.permissions(apiUtils, apiConfig, apiImpl, frame);

      if (apiImpl.cache) {
        const response = await apiImpl.cache.get(cacheKey, getResponse);
        if (response) {
          return STAGES.serialisation.forReader(response, apiUtils, apiConfig, frame);
        }
      }

      async function getResponse() {
        const response = await STAGES.query(apiUtils, apiConfig, apiImpl, frame);
        await STAGES.serialisation.output(response, apiUtils, apiConfig, apiImpl, frame);
        return frame.response;
      }

      const response = await getResponse();

      if (apiImpl.cache) {
        await apiImpl.cache.set(cacheKey, response);
      }

      return STAGES.serialisation.forReader(response, apiUtils, apiConfig, frame);
    } as ControllerHandler;
    obj[method] = implWrapper;

    Object.assign(implWrapper, apiImpl);
    apiConfigs.set(implWrapper, Object.freeze({ docName, method }));
    return obj;
  }, {});

  controllerMap.set(apiController, result);

  return result;
}

export { STAGES };
export default Object.assign(pipeline, { STAGES });
