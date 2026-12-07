import assert from 'node:assert/strict';
import path from 'node:path';
import sinon from 'sinon';
import type commentsRoot from '../../../../../core/server/services/comments';

const fs = require('node:fs/promises') as typeof import('node:fs/promises');
const { IncorrectUsageError } = require('@tryghost/errors');
const emailService = require('../../../../../core/server/services/email-service');
const { MemberCommentEvent } = require('../../../../../core/shared/events');
const ROOT_PATH = require.resolve('../../../../../core/server/services/comments');
const EVENT_BUS_PATH = require.resolve('../../../../../core/shared/event-bus');

describe('Comments service root', function () {
  const sandbox = sinon.createSandbox();
  let previousModule: NodeJS.Module | undefined;
  let previousEventBusModule: NodeJS.Module | undefined;
  let previousRenderer: PropertyDescriptor | undefined;
  let root: typeof commentsRoot;
  let initializedEventBus: unknown;
  let busWarn: sinon.SinonStub;

  beforeEach(function () {
    previousModule = require.cache[ROOT_PATH];
    previousEventBusModule = require.cache[EVENT_BUS_PATH];
    previousRenderer = Object.getOwnPropertyDescriptor(emailService, 'renderer');
    delete require.cache[ROOT_PATH];
    delete require.cache[EVENT_BUS_PATH];
    busWarn = sandbox.stub();
    initializedEventBus = require(EVENT_BUS_PATH).init({
      logger: { error: sandbox.stub(), warn: busWarn },
      afterCommit: (_tx: unknown, fn: () => unknown) => fn(),
    });
    root = require(ROOT_PATH).default;
  });

  afterEach(function () {
    // The bus warns about a payload that fails its schema.
    sinon.assert.notCalled(busWarn);
    sandbox.restore();
    if (previousRenderer) {
      Object.defineProperty(emailService, 'renderer', previousRenderer);
    } else {
      delete emailService.renderer;
    }
    delete require.cache[ROOT_PATH];
    if (previousModule) {
      require.cache[ROOT_PATH] = previousModule;
    }
    delete require.cache[EVENT_BUS_PATH];
    if (previousEventBusModule) {
      require.cache[EVENT_BUS_PATH] = previousEventBusModule;
    }
  });

  it('rejects init when shared/event-bus has not been initialized yet', async function () {
    delete require.cache[ROOT_PATH];
    delete require.cache[EVENT_BUS_PATH];
    const uninitializedRoot: typeof commentsRoot = require(ROOT_PATH).default;

    await assert.rejects(
      uninitializedRoot.init(),
      (err: unknown) =>
        err instanceof IncorrectUsageError &&
        err instanceof Error &&
        /Event bus used before init\(\)/.test(err.message),
    );
  });

  it('injects the initialized eventBus and MemberCommentEvent into the service api', async function () {
    await root.init();

    assert.equal(root.service.api.eventBus, initializedEventBus);
    assert.equal(root.service.api.MemberCommentEvent, MemberCommentEvent);
  });

  for (const name of ['new-comment', 'new-comment-reply', 'report']) {
    it(`wires the UTF-8 source of the ${name} template into the renderer`, async function () {
      await root.init();
      const renderer = root.service.api.emails.commentsServiceEmailRenderer;
      const expected = await fs.readFile(
        path.join(path.dirname(ROOT_PATH), 'email-templates', `${name}.hbs`),
        'utf8',
      );

      const source = await renderer.readTemplate(name);

      assert.equal(typeof source, 'string');
      assert.equal(source, expected);
    });
  }

  for (const name of ['unknown', '../index', 'toString', '__proto__']) {
    it(`rejects the template name ${name} before reading any file`, async function () {
      await root.init();
      const readFile = sandbox.spy(fs, 'readFile');
      const renderer = root.service.api.emails.commentsServiceEmailRenderer;

      await assert.rejects(renderer.renderEmailTemplate(name, {}), IncorrectUsageError);

      sinon.assert.notCalled(readFile);
    });
  }

  it('resolves the current Email renderer only when creating an unsubscribe link', async function () {
    const getRenderer = sandbox.stub().throws(new Error('Email has not initialized'));
    Object.defineProperty(emailService, 'renderer', {
      configurable: true,
      get: getRenderer,
    });

    await root.init();

    sinon.assert.notCalled(getRenderer);
    const emails = root.service.api.emails;
    const firstRenderer = {
      createUnsubscribeUrl: sandbox.stub().returns('https://example.com/first-unsubscribe/'),
    };
    getRenderer.returns(firstRenderer);

    assert.equal(
      emails.createUnsubscribeUrl('member-uuid', { comments: true }),
      'https://example.com/first-unsubscribe/',
    );
    sinon.assert.calledOnceWithExactly(firstRenderer.createUnsubscribeUrl, 'member-uuid', {
      comments: true,
    });
    sinon.assert.calledOn(firstRenderer.createUnsubscribeUrl, firstRenderer);

    const nextRenderer = {
      createUnsubscribeUrl: sandbox.stub().returns('https://example.com/next-unsubscribe/'),
    };
    getRenderer.returns(nextRenderer);

    assert.equal(
      emails.createUnsubscribeUrl('another-member-uuid', { comments: true }),
      'https://example.com/next-unsubscribe/',
    );
    sinon.assert.calledOnceWithExactly(nextRenderer.createUnsubscribeUrl, 'another-member-uuid', {
      comments: true,
    });
    sinon.assert.calledOn(nextRenderer.createUnsubscribeUrl, nextRenderer);
    sinon.assert.calledOnce(firstRenderer.createUnsubscribeUrl);
    sinon.assert.calledTwice(getRenderer);
  });
});
