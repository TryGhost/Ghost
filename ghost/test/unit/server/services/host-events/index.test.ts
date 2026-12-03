import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { EventEmitter } from 'node:events';
import sinon from 'sinon';
import type hostEventsRoot from '../../../../../core/server/services/host-events';
import {
  HostEventsService,
  type HostEventsServiceDeps,
} from '../../../../../core/server/services/host-events/host-events-service';
import { createLoggingFake } from '../../../../utils/logging-utils';

const events: EventEmitter = require('../../../../../core/server/lib/common/events');
const config: HostEventsServiceDeps['config'] = require('../../../../../core/shared/config');
const settingsCache: HostEventsServiceDeps['settingsCache'] = require('../../../../../core/shared/settings-cache');
const logging: HostEventsServiceDeps['logging'] = require('@tryghost/logging');
const urlUtils: HostEventsServiceDeps['urlUtils'] =
  require('../../../../../core/shared/url-utils').default;

const { IncorrectUsageError } = require('@tryghost/errors');

const ROOT_PATH = require.resolve('../../../../../core/server/services/host-events');
const EVENT_NAME = 'settings.title.edited';
const WEBHOOK_ORIGIN = 'https://host-events.example';
const WEBHOOK_URL = `${WEBHOOK_ORIGIN}/v1/ghost/events`;
const WEBHOOK_SECRET = 'not-a-live-secret';
const SITE_UUID = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const SITE_URL = 'https://example.ghost.io/';
const SAMPLE_TITLE = 'Acme Weekly';
const PREVIOUS_TITLE = 'Acme Daily';

function titleModel(
  value: unknown,
  options: {
    key?: string;
    previousValue?: unknown;
    includePrevious?: boolean;
    valueChanged?: boolean;
  } = {},
) {
  const {
    key = 'title',
    previousValue,
    includePrevious = previousValue !== undefined,
    valueChanged = includePrevious,
  } = options;
  const attributes: Record<string, unknown> = { key, value };
  const previousAttributes: Record<string, unknown> = {};
  const changed: Record<string, unknown> = {};
  if (includePrevious) {
    previousAttributes.value = previousValue;
  }
  if (valueChanged) {
    changed.value = value;
  }

  return {
    get: (field: string) => attributes[field],
    _changed: changed,
    _previousAttributes: previousAttributes,
  };
}

describe('Host Events service root', function () {
  let originalModule: NodeJS.Module | undefined;
  let root: typeof hostEventsRoot | undefined;
  let sandbox: sinon.SinonSandbox;
  let getConfig: sinon.SinonStub<[string], unknown>;
  let getSetting: sinon.SinonStub<[string], unknown>;
  let getSiteUrl: sinon.SinonStub<[], string>;
  let loggedError: sinon.SinonStub<unknown[], void>;
  let originalListeners: ReturnType<EventEmitter['listeners']>;

  beforeEach(function () {
    originalModule = require.cache[ROOT_PATH];
    originalListeners = events.listeners(EVENT_NAME);
    delete require.cache[ROOT_PATH];
    sandbox = sinon.createSandbox();

    getConfig = sandbox.stub(config, 'get').callThrough();
    getConfig.withArgs('hostSettings:events:webhookUrl').returns(WEBHOOK_URL);
    getConfig.withArgs('hostSettings:events:webhookSecret').returns(WEBHOOK_SECRET);

    getSetting = sandbox.stub(settingsCache, 'get').callThrough();
    getSetting.withArgs('site_uuid').returns(SITE_UUID);

    getSiteUrl = sandbox.stub(urlUtils, 'getSiteUrl').returns(SITE_URL);
    sandbox.stub(logging, 'info');
    sandbox.stub(logging, 'warn');
    loggedError = sandbox.stub(logging, 'error');
  });

  afterEach(async function () {
    if (root) {
      await root.stop();
    }
    for (const listener of events.listeners(EVENT_NAME)) {
      if (!originalListeners.includes(listener)) {
        events.removeListener(EVENT_NAME, listener as (...args: unknown[]) => void);
      }
    }
    root = undefined;
    sandbox.restore();
    if (originalModule) {
      require.cache[ROOT_PATH] = originalModule;
    } else {
      delete require.cache[ROOT_PATH];
    }
  });

  async function initRoot() {
    root = require(ROOT_PATH).default as typeof hostEventsRoot;
    await root.init();
    return root.service!;
  }

  function addedListener(baseline: ReturnType<EventEmitter['listeners']> = originalListeners) {
    const added = events.listeners(EVENT_NAME).filter((listener) => !baseline.includes(listener));
    assert.equal(added.length, 1);
    return added[0];
  }

  function createService(request: sinon.SinonStub = sandbox.stub().resolves(null)) {
    const loggingFake = createLoggingFake();
    return {
      request,
      logging: loggingFake,
      service: new HostEventsService({
        config,
        settingsCache,
        logging: loggingFake,
        request,
        urlUtils,
        events,
      }),
    };
  }

  it('subscribes only at init and delivers once after repeated init', async function () {
    const subscribe = sandbox.spy(events, 'on');
    root = require(ROOT_PATH).default as typeof hostEventsRoot;
    assert.throws(() => root!.service, IncorrectUsageError);
    sinon.assert.notCalled(subscribe);

    await root.init();
    const service = root.service;
    assert.ok(service);
    await root.init();
    assert.equal(root.service, service);
    const listener = addedListener();

    const send = sandbox.stub(service, 'sendTitleChanged').resolves();
    const model = titleModel(SAMPLE_TITLE);
    events.emit(EVENT_NAME, model);
    events.emit(EVENT_NAME, model, { importing: false });
    events.emit(EVENT_NAME, model, { importing: true });
    sinon.assert.calledThrice(send);
    sinon.assert.calledWithExactly(send.firstCall, model);
    sinon.assert.calledWithExactly(send.secondCall, model);
    sinon.assert.calledWithExactly(send.thirdCall, model);
    assert.equal(events.listeners(EVENT_NAME).filter((entry) => entry === listener).length, 1);
  });

  it('removes a failed partial subscription and retries cleanly', async function () {
    const unrelated = () => {};
    events.on(EVENT_NAME, unrelated);
    const listenersBeforeInit = events.listeners(EVENT_NAME);
    const failure = new Error('Cannot subscribe to title edits');
    const on = events.on;
    const subscribe = sandbox.stub(events, 'on').callsFake(function (name, listener) {
      on.call(events, name, listener);
      if (name === EVENT_NAME) {
        throw failure;
      }
      return events;
    });
    root = require(ROOT_PATH).default as typeof hostEventsRoot;

    await assert.rejects(root.init(), (error) => error === failure);
    assert.throws(() => root!.service, IncorrectUsageError);
    assert.deepEqual(events.listeners(EVENT_NAME), listenersBeforeInit);

    subscribe.restore();
    await root.init();
    assert.ok(root.service);
    assert.deepEqual(events.listeners(EVENT_NAME), [
      ...listenersBeforeInit,
      addedListener(listenersBeforeInit),
    ]);
  });

  it('stops listening on stop and delivers once after the next init', async function () {
    const unrelated = () => {};
    events.on(EVENT_NAME, unrelated);
    const listenersBeforeInit = events.listeners(EVENT_NAME);
    const service = await initRoot();
    const send = sandbox.stub(service, 'sendTitleChanged').resolves();

    await root!.stop();
    assert.deepEqual(events.listeners(EVENT_NAME), listenersBeforeInit);
    events.emit(EVENT_NAME, titleModel(SAMPLE_TITLE));
    sinon.assert.notCalled(send);
    assert.equal(root!.service, service);

    await root!.init();
    assert.equal(root!.service, service);
    assert.deepEqual(events.listeners(EVENT_NAME), [
      ...listenersBeforeInit,
      addedListener(listenersBeforeInit),
    ]);
    events.emit(EVENT_NAME, titleModel(SAMPLE_TITLE));
    sinon.assert.calledOnce(send);
  });

  it('POSTs a signed settings.title.edited payload through the wired request helper', async function () {
    const { service, request, logging: loggingFake } = createService();

    await service.sendTitleChanged(titleModel(SAMPLE_TITLE, { previousValue: PREVIOUS_TITLE }));

    sinon.assert.calledOnce(request);
    const [requestUrl, requestOptions] = request.firstCall.args as [
      string,
      {
        method: string;
        body: string;
        headers: Record<string, string>;
      },
    ];
    assert.equal(requestUrl, WEBHOOK_URL);
    assert.equal(requestOptions.method, 'POST');
    assert.deepEqual(JSON.parse(requestOptions.body), {
      type: 'settings.title.edited',
      siteUuid: SITE_UUID,
      siteUrl: SITE_URL,
      setting: {
        current: { key: 'title', value: SAMPLE_TITLE },
        previous: { value: PREVIOUS_TITLE },
      },
    });

    const timestamp = requestOptions.headers['X-Ghost-Request-Timestamp'];
    const expectedSignature = crypto
      .createHmac('sha256', WEBHOOK_SECRET)
      .update(`${timestamp}:${requestOptions.body}`)
      .digest('base64');
    assert.equal(requestOptions.headers['X-Ghost-Signature'], expectedSignature);
    assert.equal(Object.prototype.hasOwnProperty.call(request.firstCall.args[1], 'retry'), false);
    sinon.assert.calledOnceWithExactly(
      loggingFake.info,
      `Triggering host events webhook to "${WEBHOOK_ORIGIN}"`,
    );
    sinon.assert.calledOnce(getSiteUrl);
  });

  it('captures previous from the model event path and keeps webhook previous semantics', async function () {
    const { service, request } = createService();
    service.subscribeEvents();

    events.emit(EVENT_NAME, titleModel(SAMPLE_TITLE, { previousValue: PREVIOUS_TITLE }));
    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });

    sinon.assert.calledOnce(request);
    assert.deepEqual(JSON.parse((request.firstCall.args[1] as { body: string }).body).setting, {
      current: { key: 'title', value: SAMPLE_TITLE },
      previous: { value: PREVIOUS_TITLE },
    });

    request.resetHistory();
    // Full _previousAttributes without value in _changed → previous stays empty.
    events.emit(
      EVENT_NAME,
      titleModel(SAMPLE_TITLE, {
        previousValue: PREVIOUS_TITLE,
        includePrevious: true,
        valueChanged: false,
      }),
    );
    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });
    assert.deepEqual(JSON.parse((request.firstCall.args[1] as { body: string }).body).setting, {
      current: { key: 'title', value: SAMPLE_TITLE },
      previous: {},
    });

    request.resetHistory();
    events.emit(EVENT_NAME, titleModel(null, { previousValue: null, includePrevious: true }));
    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });
    assert.deepEqual(JSON.parse((request.firstCall.args[1] as { body: string }).body).setting, {
      current: { key: 'title', value: null },
      previous: { value: null },
    });

    service.unsubscribeEvents();
  });

  it('sends stored title values without trimming or skipping empties', async function () {
    const { service, request } = createService();

    for (const value of ['', '   ', null, undefined]) {
      await service.sendTitleChanged(titleModel(value, { previousValue: PREVIOUS_TITLE }));
    }

    assert.equal(request.callCount, 4);
    assert.deepEqual(
      request
        .getCalls()
        .map((call) => JSON.parse((call.args[1] as { body: string }).body).setting.current.value),
      ['', '   ', null, undefined],
    );
  });

  it('does not request when config is incomplete', async function () {
    getConfig.withArgs('hostSettings:events:webhookUrl').returns('');
    const { service, request, logging: loggingFake } = createService();

    await service.sendTitleChanged(titleModel(SAMPLE_TITLE));
    sinon.assert.notCalled(request);
    sinon.assert.notCalled(loggingFake.warn);

    getConfig.withArgs('hostSettings:events:webhookUrl').returns(undefined);
    await service.sendTitleChanged(titleModel(SAMPLE_TITLE));
    sinon.assert.notCalled(request);
    sinon.assert.notCalled(loggingFake.warn);

    getConfig.withArgs('hostSettings:events:webhookUrl').returns(WEBHOOK_URL);
    getConfig.withArgs('hostSettings:events:webhookSecret').returns('');
    await service.sendTitleChanged(titleModel(SAMPLE_TITLE));
    sinon.assert.notCalled(request);
    sinon.assert.calledOnce(loggingFake.warn);

    getConfig.withArgs('hostSettings:events:webhookSecret').returns(null);
    await service.sendTitleChanged(titleModel(SAMPLE_TITLE));
    sinon.assert.notCalled(request);
    sinon.assert.calledTwice(loggingFake.warn);
  });

  it('sends an empty siteUuid when site_uuid is missing', async function () {
    getSetting.withArgs('site_uuid').returns(undefined);
    const { service, request, logging: loggingFake } = createService();

    await service.sendTitleChanged(titleModel(SAMPLE_TITLE));

    sinon.assert.calledOnce(request);
    const [, requestOptions] = request.firstCall.args as [string, { body: string }];
    assert.equal(JSON.parse(requestOptions.body).siteUuid, '');
    sinon.assert.notCalled(loggingFake.warn);

    getSetting.withArgs('site_uuid').returns(null);
    await service.sendTitleChanged(titleModel(SAMPLE_TITLE));
    sinon.assert.calledTwice(request);
    const [, secondOptions] = request.secondCall.args as [string, { body: string }];
    assert.equal(JSON.parse(secondOptions.body).siteUuid, '');
  });

  it('swallows rejected sendTitleChanged from the event handler', async function () {
    const service = await initRoot();
    const send = sandbox.stub(service, 'sendTitleChanged').rejects(new Error('boom'));

    assert.doesNotThrow(() => events.emit(EVENT_NAME, titleModel(SAMPLE_TITLE)));
    sinon.assert.calledOnce(send);
    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });
  });

  it('swallows synchronous preparation failures inside the async send path', async function () {
    const service = await initRoot();
    const error = new Error('Cannot read title');
    const send = sandbox.spy(service, 'sendTitleChanged');

    assert.doesNotThrow(() =>
      events.emit(EVENT_NAME, {
        get: () => {
          throw error;
        },
      }),
    );
    sinon.assert.calledOnce(send);
    await send.lastCall.returnValue;
    sinon.assert.calledOnceWithExactly(
      loggedError,
      { err: error },
      'Failed to prepare host events webhook',
    );
  });

  it('returns from the event handler while the request is still unresolved', async function () {
    const { promise, reject } = Promise.withResolvers<unknown>();
    const {
      service,
      request,
      logging: loggingFake,
    } = createService(sandbox.stub().returns(promise));
    const send = sandbox.spy(service, 'sendTitleChanged');
    service.subscribeEvents();

    assert.doesNotThrow(() => events.emit(EVENT_NAME, titleModel(SAMPLE_TITLE)));
    sinon.assert.calledOnce(request);
    sinon.assert.calledOnce(loggingFake.info);
    sinon.assert.notCalled(loggingFake.error);

    reject(Object.assign(new Error('unavailable'), { response: { statusCode: 503 } }));
    await send.lastCall.returnValue;
    sinon.assert.calledOnceWithExactly(
      loggingFake.error,
      `Failed to send host events webhook to "${WEBHOOK_ORIGIN}": HTTP 503`,
    );

    service.unsubscribeEvents();
  });
});
