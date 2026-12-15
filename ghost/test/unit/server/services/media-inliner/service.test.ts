import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import sinon from 'sinon';
import { createLoggingFake } from '../../../../utils/logging-utils';

const rootPath = require.resolve('../../../../../core/server/services/media-inliner');

const readFixture = (fixture: string) =>
  fs.readFileSync(path.join(__dirname, '../../../../utils/fixtures/images', fixture));

describe('media-inliner service', function () {
  const imageStorage = { type: 'images' };
  const mediaStorage = { type: 'media' };
  const fileStorage = { type: 'files' };

  let getMediaStorage: (extension: string, fileBuffer: Buffer) => Promise<unknown>;
  let savedRoot: NodeJS.Module | undefined;

  beforeEach(async function () {
    // The root keeps the manager boot passes it, so load a fresh one for this
    // file's fake manager and restore the original for the files that captured it.
    savedRoot = require.cache[rootPath];
    delete require.cache[rootPath];
    const mediaInlinerService = require(rootPath).default;
    const storages: Record<string, unknown> = {
      'storage:images': imageStorage,
      'storage:media': mediaStorage,
      'storage:files': fileStorage,
    };
    const getAdapter = sinon.stub().callsFake((name) => storages[name as string]);

    await mediaInlinerService.init({
      adapterManager: { getAdapter },
      logging: createLoggingFake(),
    });
    getMediaStorage = mediaInlinerService.service.getMediaStorage;
  });

  afterEach(function () {
    sinon.restore();
    delete require.cache[rootPath];
    if (savedRoot) {
      require.cache[rootPath] = savedRoot;
    }
  });

  it('stores images whose contents are an allowed image format', async function () {
    assert.equal(await getMediaStorage('.jpg', readFixture('ghosticon.jpg')), imageStorage);
    assert.equal(await getMediaStorage('.png', readFixture('ghost-logo.png')), imageStorage);
  });

  it('does not store images whose contents are not an allowed image format', async function () {
    assert.equal(await getMediaStorage('.jpg', readFixture('ghosticon.avif')), null);
    assert.equal(await getMediaStorage('.gif', Buffer.from('not an image')), null);
  });

  it('stores SVGs as images', async function () {
    assert.equal(await getMediaStorage('.svg', readFixture('ghost-logo.svg')), imageStorage);
  });

  it('picks media and file storage by extension', async function () {
    assert.equal(await getMediaStorage('.mp4', Buffer.from('')), mediaStorage);
    assert.equal(await getMediaStorage('.pdf', Buffer.from('')), fileStorage);
    assert.equal(await getMediaStorage('.exe', Buffer.from('')), null);
  });
});
