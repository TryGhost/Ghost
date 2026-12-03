import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { EventEmitter } from 'node:events';
import sinon from 'sinon';
import type contentCheckRoot from '../../../../../core/server/services/content-check';
import {
  ContentCheckService,
  type ContentCheckServiceDeps,
} from '../../../../../core/server/services/content-check/content-check-service';
import { createLoggingFake } from '../../../../utils/logging-utils';

const events: EventEmitter = require('../../../../../core/server/lib/common/events');
const config: ContentCheckServiceDeps['config'] = require('../../../../../core/shared/config');
const logging: ContentCheckServiceDeps['logging'] = require('@tryghost/logging');
const urlUtils: ContentCheckServiceDeps['urlUtils'] =
  require('../../../../../core/shared/url-utils').default;

const { IncorrectUsageError } = require('@tryghost/errors');

const ROOT_PATH = require.resolve('../../../../../core/server/services/content-check');
const EVENT_NAME = 'settings.title.edited';
const WEBHOOK_ORIGIN = 'https://content-check.example';
const WEBHOOK_URL = `${WEBHOOK_ORIGIN}/v1/ghost/events`;
const WEBHOOK_SECRET = 'not-a-live-secret';
const SITE_ID = '123456';
const SITE_URL = 'https://example.ghost.io/';
const SAMPLE_TITLE = 'Acme Weekly';

function titleModel(value: unknown) {
  return {
    get: (field: string) => (field === 'value' ? value : undefined),
  };
}

describe('Content Check service root', function () {
  let originalModule: NodeJS.Module | undefined;
  let root: typeof contentCheckRoot | undefined;
  let sandbox: sinon.SinonSandbox;
  let getConfig: sinon.SinonStub<[string], unknown>;
  let getSiteUrl: sinon.SinonStub<[], string>;
  let loggedError: sinon.SinonStub<unknown[], void>;
  let originalListeners: ReturnType<EventEmitter['listeners']>;

  beforeEach(function () {
    originalModule = require.cache[ROOT_PATH];
    originalListeners = events.listeners(EVENT_NAME);
    delete require.cache[ROOT_PATH];
    sandbox = sinon.createSandbox();

    getConfig = sandbox.stub(config, 'get').callThrough();
    getConfig.withArgs('hostSettings:contentCheck:webhookUrl').returns(WEBHOOK_URL);
    getConfig.withArgs('hostSettings:contentCheck:webhookSecret').returns(WEBHOOK_SECRET);
    getConfig.withArgs('hostSettings:siteId').returns(SITE_ID);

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
    root = require(ROOT_PATH).default as typeof contentCheckRoot;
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
      service: new ContentCheckService({
        config,
        logging: loggingFake,
        request,
        urlUtils,
        events,
      }),
    };
  }

  it('subscribes only at init and delivers once after repeated init', async function () {
    const subscribe = sandbox.spy(events, 'on');
    root = require(ROOT_PATH).default as typeof contentCheckRoot;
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
    root = require(ROOT_PATH).default as typeof contentCheckRoot;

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

    await service.sendTitleChanged(titleModel(SAMPLE_TITLE));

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
      siteId: SITE_ID,
      siteUrl: SITE_URL,
      title: SAMPLE_TITLE,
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
      `Triggering content check webhook to "${WEBHOOK_ORIGIN}"`,
    );
    sinon.assert.calledOnce(getSiteUrl);
  });

  it('stringifies a numeric siteId for the signed payload', async function () {
    getConfig.withArgs('hostSettings:siteId').returns(123456);
    const { service, request } = createService();

    await service.sendTitleChanged(titleModel(SAMPLE_TITLE));

    sinon.assert.calledOnce(request);
    const [, requestOptions] = request.firstCall.args as [string, { body: string }];
    assert.equal(JSON.parse(requestOptions.body).siteId, '123456');
  });

  it('does not request when config is incomplete', async function () {
    getConfig.withArgs('hostSettings:contentCheck:webhookUrl').returns('');
    const { service, request, logging: loggingFake } = createService();

    await service.sendTitleChanged(titleModel(SAMPLE_TITLE));
    sinon.assert.notCalled(request);
    sinon.assert.notCalled(loggingFake.warn);

    getConfig.withArgs('hostSettings:contentCheck:webhookUrl').returns(undefined);
    await service.sendTitleChanged(titleModel(SAMPLE_TITLE));
    sinon.assert.notCalled(request);
    sinon.assert.notCalled(loggingFake.warn);

    getConfig.withArgs('hostSettings:contentCheck:webhookUrl').returns(WEBHOOK_URL);
    getConfig.withArgs('hostSettings:contentCheck:webhookSecret').returns('');
    await service.sendTitleChanged(titleModel(SAMPLE_TITLE));
    sinon.assert.notCalled(request);
    sinon.assert.calledOnce(loggingFake.warn);

    getConfig.withArgs('hostSettings:contentCheck:webhookSecret').returns(null);
    await service.sendTitleChanged(titleModel(SAMPLE_TITLE));
    sinon.assert.notCalled(request);
    sinon.assert.calledTwice(loggingFake.warn);
  });

  it('sends an empty siteId when hostSettings:siteId is missing', async function () {
    getConfig.withArgs('hostSettings:siteId').returns(undefined);
    const { service, request, logging: loggingFake } = createService();

    await service.sendTitleChanged(titleModel(SAMPLE_TITLE));

    sinon.assert.calledOnce(request);
    const [, requestOptions] = request.firstCall.args as [string, { body: string }];
    assert.equal(JSON.parse(requestOptions.body).siteId, '');
    sinon.assert.notCalled(loggingFake.warn);

    getConfig.withArgs('hostSettings:siteId').returns(null);
    await service.sendTitleChanged(titleModel(SAMPLE_TITLE));
    sinon.assert.calledTwice(request);
    const [, secondOptions] = request.secondCall.args as [string, { body: string }];
    assert.equal(JSON.parse(secondOptions.body).siteId, '');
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

  it('skips empty, null, and whitespace-only titles', async function () {
    const { service, request, logging: loggingFake } = createService();

    for (const value of ['', '   ', null, undefined]) {
      await service.sendTitleChanged(titleModel(value));
      sinon.assert.notCalled(request);
    }
    sinon.assert.notCalled(loggingFake.info);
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
      'Failed to prepare content check webhook',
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
      `Failed to send content check webhook to "${WEBHOOK_ORIGIN}": HTTP 503`,
    );

    service.unsubscribeEvents();
  });
});
