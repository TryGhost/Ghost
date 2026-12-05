const assert = require('node:assert/strict');
const { Blob } = require('node:buffer');
const crypto = require('node:crypto');
const path = require('path');
const fs = require('fs-extra');
const supertest = require('supertest');
const sinon = require('sinon');
const localUtils = require('./utils');
const config = require('../../../core/shared/config');
const logging = require('@tryghost/logging');
const adapterManager = require('../../../core/server/services/adapter-manager').default;

describe('Media API', function () {
  // NOTE: holds paths to media that need to be cleaned up after the tests are run
  const media = [];
  let request;

  beforeAll(async function () {
    await localUtils.startGhost();
    request = supertest.agent(config.get('url'));
    await localUtils.doAuth(request);
  });

  afterAll(function () {
    media.forEach(function (image) {
      fs.removeSync(config.get('paths').appRoot + image);
    });
  });

  afterEach(function () {
    sinon.restore();
  });

  describe('media/upload', function () {
    it('Can upload a MP4', async function () {
      const res = await request
        .post(localUtils.API.getApiQuery('media/upload'))
        .set('Origin', config.get('url'))
        .expect('Content-Type', /json/)
        .field('ref', 'https://ghost.org/sample_640x360.mp4')
        .attach('file', path.join(__dirname, '/../../utils/fixtures/media/sample_640x360.mp4'))
        .attach('thumbnail', path.join(__dirname, '/../../utils/fixtures/images/ghost-logo.png'))
        .expect(201);

      assert.match(
        new URL(res.body.media[0].url).pathname,
        /\/content\/media\/\d+\/\d+\/sample_640x360\.mp4/,
      );
      assert.match(
        new URL(res.body.media[0].thumbnail_url).pathname,
        /\/content\/media\/\d+\/\d+\/sample_640x360_thumb\.png/,
      );
      assert.equal(res.body.media[0].ref, 'https://ghost.org/sample_640x360.mp4');

      media.push(new URL(res.body.media[0].url).pathname);
      media.push(new URL(res.body.media[0].thumbnail_url).pathname);
    });

    it('Logs a content hash for the video and its thumbnail', async function () {
      const videoPath = path.join(__dirname, '/../../utils/fixtures/media/sample_640x360.mp4');
      const thumbnailPath = path.join(__dirname, '/../../utils/fixtures/images/ghost-logo.png');
      const sha256 = (filePath) =>
        crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
      const infoSpy = sinon.spy(logging, 'info');

      const res = await request
        .post(localUtils.API.getApiQuery('media/upload'))
        .set('Origin', config.get('url'))
        .attach('file', videoPath)
        .attach('thumbnail', thumbnailPath)
        .expect(201);
      const videoUrlPath = new URL(res.body.media[0].url).pathname;
      const thumbnailUrlPath = new URL(res.body.media[0].thumbnail_url).pathname;
      media.push(videoUrlPath);
      media.push(thumbnailUrlPath);

      const logged = (name) =>
        infoSpy.args.map(([fields]) => fields).filter((fields) => fields?.event?.name === name);

      const [video] = logged('media.upload.saved');
      assert.equal(video.sha256, sha256(videoPath));
      assert.equal(video.bytes, fs.statSync(videoPath).size);
      // Local storage returns a relative URL, which the API serializer makes absolute
      assert.equal(video.url, videoUrlPath);

      const [thumbnail] = logged('media.thumbnail.saved');
      assert.equal(thumbnail.sha256, sha256(thumbnailPath));
      assert.equal(thumbnail.url, thumbnailUrlPath);
    });

    it('Can upload a WebM without a thumbnail', async function () {
      const res = await request
        .post(localUtils.API.getApiQuery('media/upload'))
        .set('Origin', config.get('url'))
        .expect('Content-Type', /json/)
        .field('ref', 'https://ghost.org/sample_640x360.webm')
        .attach('file', path.join(__dirname, '/../../utils/fixtures/media/sample_640x360.webm'))
        .expect(201);

      assert.match(
        new URL(res.body.media[0].url).pathname,
        /\/content\/media\/\d+\/\d+\/sample_640x360\.webm/,
      );
      assert.equal(res.body.media[0].thumbnail_url, null);
      assert.equal(res.body.media[0].ref, 'https://ghost.org/sample_640x360.webm');

      media.push(new URL(res.body.media[0].url).pathname);
    });

    it('Can upload an Ogg', async function () {
      const res = await request
        .post(localUtils.API.getApiQuery('media/upload'))
        .set('Origin', config.get('url'))
        .expect('Content-Type', /json/)
        .field('ref', 'https://ghost.org/sample_640x360.ogv')
        .attach('file', path.join(__dirname, '/../../utils/fixtures/media/sample_640x360.ogv'))
        .attach('thumbnail', path.join(__dirname, '/../../utils/fixtures/images/ghost-logo.png'))
        .expect(201);

      assert.match(
        new URL(res.body.media[0].url).pathname,
        /\/content\/media\/\d+\/\d+\/sample_640x360\.ogv/,
      );
      assert.equal(res.body.media[0].ref, 'https://ghost.org/sample_640x360.ogv');

      media.push(new URL(res.body.media[0].url).pathname);
    });

    it('Can upload an Ogg audio with application/ogg content type', async function () {
      const res = await request
        .post(localUtils.API.getApiQuery('media/upload'))
        .set('Origin', config.get('url'))
        .expect('Content-Type', /json/)
        .field('ref', 'https://ghost.org/sample.ogg')
        .attach('file', path.join(__dirname, '/../../utils/fixtures/media/sample.ogg'), {
          filename: 'sample.ogg',
          contentType: 'application/ogg',
        })
        .attach('thumbnail', path.join(__dirname, '/../../utils/fixtures/images/ghost-logo.png'))
        .expect(201);

      assert.match(
        new URL(res.body.media[0].url).pathname,
        /\/content\/media\/\d+\/\d+\/sample\.ogg/,
      );
      assert.equal(res.body.media[0].ref, 'https://ghost.org/sample.ogg');

      media.push(new URL(res.body.media[0].url).pathname);
    });

    it('Can upload an mp3', async function () {
      const res = await request
        .post(localUtils.API.getApiQuery('media/upload'))
        .set('Origin', config.get('url'))
        .expect('Content-Type', /json/)
        .field('ref', 'audio_file_123')
        .attach('file', path.join(__dirname, '/../../utils/fixtures/media/sample.mp3'))
        .expect(201);

      assert.match(
        new URL(res.body.media[0].url).pathname,
        /\/content\/media\/\d+\/\d+\/sample\.mp3/,
      );
      assert.equal(res.body.media[0].ref, 'audio_file_123');

      media.push(new URL(res.body.media[0].url).pathname);
    });

    it('Can upload an m4a with audio/mp4 content type', async function () {
      const res = await request
        .post(localUtils.API.getApiQuery('media/upload'))
        .set('Origin', config.get('url'))
        .expect('Content-Type', /json/)
        .field('ref', 'audio_file_mp4')
        .attach('file', path.join(__dirname, '/../../utils/fixtures/media/sample.m4a'), {
          filename: 'audio-mp4.m4a',
          contentType: 'audio/mp4',
        })
        .expect(201);

      assert.match(
        new URL(res.body.media[0].url).pathname,
        /\/content\/media\/\d+\/\d+\/audio-mp4\.m4a/,
      );
      assert.equal(res.body.media[0].ref, 'audio_file_mp4');

      media.push(new URL(res.body.media[0].url).pathname);
    });

    it('Can upload an m4a with audio/x-m4a content type', async function () {
      const res = await request
        .post(localUtils.API.getApiQuery('media/upload'))
        .set('Origin', config.get('url'))
        .expect('Content-Type', /json/)
        .field('ref', 'audio_file_x_m4a')
        .attach('file', path.join(__dirname, '/../../utils/fixtures/media/sample.m4a'), {
          filename: 'audio-x-m4a.m4a',
          contentType: 'audio/x-m4a',
        })
        .expect(201);

      assert.match(
        new URL(res.body.media[0].url).pathname,
        /\/content\/media\/\d+\/\d+\/audio-x-m4a\.m4a/,
      );
      assert.equal(res.body.media[0].ref, 'audio_file_x_m4a');

      media.push(new URL(res.body.media[0].url).pathname);
    });

    it('Passes the content type to the storage adapter when uploading an MP4', async function () {
      const store = adapterManager.getAdapter('storage:media');
      const saveSpy = sinon.spy(store, 'save');

      const res = await request
        .post(localUtils.API.getApiQuery('media/upload'))
        .set('Origin', config.get('url'))
        .expect('Content-Type', /json/)
        .attach('file', path.join(__dirname, '/../../utils/fixtures/media/sample_640x360.mp4'))
        .attach('thumbnail', path.join(__dirname, '/../../utils/fixtures/images/ghost-logo.png'))
        .expect(201);

      media.push(new URL(res.body.media[0].url).pathname);
      media.push(new URL(res.body.media[0].thumbnail_url).pathname);

      // save() is called twice: first for the thumbnail, then for the media file
      assert.equal(
        saveSpy.callCount,
        2,
        'save() should have been called twice (thumbnail + media)',
      );
      const thumbnailArg = saveSpy.firstCall.args[0];
      assert.equal(
        thumbnailArg.type,
        'image/png',
        'save() should receive the correct content type for the thumbnail',
      );
      const mediaArg = saveSpy.secondCall.args[0];
      assert.equal(
        mediaArg.type,
        'video/mp4',
        'save() should receive the correct content type for the media file',
      );
    });

    it('Passes the content type to the storage adapter when uploading an MP3', async function () {
      const store = adapterManager.getAdapter('storage:media');
      const saveSpy = sinon.spy(store, 'save');

      const res = await request
        .post(localUtils.API.getApiQuery('media/upload'))
        .set('Origin', config.get('url'))
        .expect('Content-Type', /json/)
        .attach('file', path.join(__dirname, '/../../utils/fixtures/media/sample.mp3'))
        .expect(201);

      media.push(new URL(res.body.media[0].url).pathname);

      assert.ok(saveSpy.calledOnce, 'save() should have been called once');
      const fileArg = saveSpy.firstCall.args[0];
      assert.equal(
        fileArg.type,
        'audio/mpeg',
        'save() should receive the correct content type for audio files',
      );
    });

    it('Can upload a MP4 with a valid SVG thumbnail', async function () {
      const res = await request
        .post(localUtils.API.getApiQuery('media/upload'))
        .set('Origin', config.get('url'))
        .expect('Content-Type', /json/)
        .attach('file', path.join(__dirname, '/../../utils/fixtures/media/sample_640x360.mp4'))
        .attach('thumbnail', path.join(__dirname, '/../../utils/fixtures/images/ghost-logo.svg'))
        .expect(201);

      media.push(new URL(res.body.media[0].url).pathname);
      media.push(new URL(res.body.media[0].thumbnail_url).pathname);

      assert.match(
        new URL(res.body.media[0].thumbnail_url).pathname,
        /\/content\/media\/\d+\/\d+\/sample_640x360_thumb\.svg/,
      );
    });

    it('Sanitizes SVG thumbnails', async function () {
      const res = await request
        .post(localUtils.API.getApiQuery('media/upload'))
        .set('Origin', config.get('url'))
        .expect('Content-Type', /json/)
        .attach('file', path.join(__dirname, '/../../utils/fixtures/media/sample_640x360.mp4'))
        .attach(
          'thumbnail',
          path.join(__dirname, '/../../utils/fixtures/images/svg-with-unsafe-script.svg'),
        )
        .expect(201);

      const thumbnailPath = new URL(res.body.media[0].thumbnail_url).pathname;
      media.push(new URL(res.body.media[0].url).pathname);
      media.push(thumbnailPath);

      const storedThumbnail = await fs.readFile(
        config.getContentPath('media') + thumbnailPath.replace('/content/media/', ''),
        'utf8',
      );
      assert.ok(storedThumbnail.includes('<svg'), 'Stored thumbnail should still be an SVG');
      assert.ok(
        !storedThumbnail.includes('<script'),
        'Stored thumbnail should not contain a <script> tag',
      );
    });

    it('Sanitizes thumbnails sent with an SVG content type and a non-SVG extension', async function () {
      const res = await request
        .post(localUtils.API.getApiQuery('media/upload'))
        .set('Origin', config.get('url'))
        .expect('Content-Type', /json/)
        .attach('file', path.join(__dirname, '/../../utils/fixtures/media/sample_640x360.mp4'))
        .attach(
          'thumbnail',
          path.join(__dirname, '/../../utils/fixtures/images/svg-with-unsafe-script.svg'),
          { filename: 'thumbnail.png', contentType: 'image/svg+xml' },
        )
        .expect(201);

      const thumbnailPath = new URL(res.body.media[0].thumbnail_url).pathname;
      media.push(new URL(res.body.media[0].url).pathname);
      media.push(thumbnailPath);

      const storedThumbnail = await fs.readFile(
        config.getContentPath('media') + thumbnailPath.replace('/content/media/', ''),
        'utf8',
      );
      assert.ok(
        !storedThumbnail.includes('<script'),
        'Stored thumbnail should not contain a <script> tag',
      );
    });

    it('Rejects invalid SVG thumbnails', async function () {
      sinon.stub(logging, 'warn');
      const res = await request
        .post(localUtils.API.getApiQuery('media/upload'))
        .set('Origin', config.get('url'))
        .expect('Content-Type', /json/)
        .attach('file', path.join(__dirname, '/../../utils/fixtures/media/sample_640x360.mp4'))
        .attach('thumbnail', path.join(__dirname, '/../../utils/fixtures/images/svg-malformed.svg'))
        .expect(415);

      assert.equal(res.body.errors[0].message, 'Please select a valid SVG image');
    });

    it('Rejects non-media file type', async function () {
      const loggingStub = sinon.stub(logging, 'warn');
      const res = await request
        .post(localUtils.API.getApiQuery('media/upload'))
        .set('Origin', config.get('url'))
        .expect('Content-Type', /json/)
        .attach('file', path.join(__dirname, '/../../utils/fixtures/images/favicon_16x_single.ico'))
        .attach('thumbnail', path.join(__dirname, '/../../utils/fixtures/images/ghost-logo.png'))
        .expect(415);

      assert.match(res.body.errors[0].message, /select a valid media file/gi);
      sinon.assert.calledOnce(loggingStub);
    });

    it('Errors when media request body is broken', async function () {
      // Manually construct a broken request body

      // Note: still using png mime type here but it doesn't matter because we're sending an invalid
      // request body anyway
      const blob = new Blob(
        [
          Buffer.from(
            'iVBORw0KGgoAAAANSUhEUgAAAAUAAAAFCAYAAACNbyblAAAAHElEQVQI12P4//8/w38GIAXDIBKE0DHxgljNBAAO9TXL0Y4OHwAAAABJRU5ErkJggg==',
            'base64',
          ),
        ],
        { type: 'image/png' },
      );
      const brokenPayload =
        '--boundary\r\nContent-Disposition: form-data; name=\"image\"; filename=\"example.png\"\r\nContent-Type: image/png\r\n\r\n';

      const brokenDataBlob = await new Blob(
        [brokenPayload, blob.slice(0, Math.floor(blob.size / 2))],
        {
          type: 'multipart/form-data; boundary=boundary',
        },
      ).text();

      sinon.stub(logging, 'error');
      const res = await request
        .post(localUtils.API.getApiQuery('media/upload'))
        .set('Content-Type', 'multipart/form-data; boundary=boundary')
        .send(brokenDataBlob)
        .expect(400);

      assert.match(res.body.errors[0].message, /The request could not be understood./gi);
    });

    it('Errors when media request body is broken #2', async function () {
      // Manually construct a broken request body

      // Note: still using png mime type here but it doesn't matter because we're sending an invalid
      // request body anyway
      const blob = new Blob(
        [
          Buffer.from(
            'iVBORw0KGgoAAAANSUhEUgAAAAUAAAAFCAYAAACNbyblAAAAHElEQVQI12P4//8/w38GIAXDIBKE0DHxgljNBAAO9TXL0Y4OHwAAAABJRU5ErkJggg==',
            'base64',
          ),
        ],
        { type: 'image/png' },
      );

      // Note: this differs from above test by not including the boundary at the end of the payload
      const brokenPayload =
        '--boundary\r\nContent-Disposition: form-data; name=\"image\"; filename=\"example.png\"\r\nContent-Type: image/png\r\n';

      const brokenDataBlob = await new Blob(
        [brokenPayload, blob.slice(0, Math.floor(blob.size / 2))],
        {
          type: 'multipart/form-data; boundary=boundary',
        },
      ).text();

      sinon.stub(logging, 'error');
      const res = await request
        .post(localUtils.API.getApiQuery('media/upload'))
        .set('Content-Type', 'multipart/form-data; boundary=boundary')
        .send(brokenDataBlob)
        .expect(400);

      assert.match(res.body.errors[0].message, /The request could not be understood./gi);
    });
  });

  describe('media/thumbnail/upload', function () {
    it('Can update existing thumbnail', async function () {
      const res = await request
        .post(localUtils.API.getApiQuery('media/upload'))
        .set('Origin', config.get('url'))
        .expect('Content-Type', /json/)
        .field('ref', 'https://ghost.org/sample_640x360.mp4')
        .attach('file', path.join(__dirname, '/../../utils/fixtures/media/sample_640x360.mp4'))
        .attach('thumbnail', path.join(__dirname, '/../../utils/fixtures/images/ghost-logo.png'))
        .expect(201);

      assert.equal(res.body.media[0].ref, 'https://ghost.org/sample_640x360.mp4');

      media.push(new URL(res.body.media[0].url).pathname);
      media.push(new URL(res.body.media[0].thumbnail_url).pathname);

      const thumbnailRes = await request
        .put(localUtils.API.getApiQuery(`media/thumbnail/upload`))
        .set('Origin', config.get('url'))
        .expect('Content-Type', /json/)
        .field('url', res.body.media[0].url)
        .field('ref', 'updated_thumbnail')
        .attach('file', path.join(__dirname, '/../../utils/fixtures/images/ghosticon.jpg'))
        .expect(200);

      const thumbnailUrl = res.body.media[0].url.replace('.mp4', '_thumb.jpg');
      assert.equal(thumbnailRes.body.media[0].url, thumbnailUrl);
      assert.equal(thumbnailRes.body.media[0].ref, 'updated_thumbnail');
      media.push(new URL(thumbnailRes.body.media[0].url).pathname);
    });

    it('Can create new thumbnail based on parent media URL without existing thumbnail', async function () {
      const res = await request
        .post(localUtils.API.getApiQuery('media/upload'))
        .set('Origin', config.get('url'))
        .expect('Content-Type', /json/)
        .field('ref', 'https://ghost.org/sample_640x360.mp4')
        .attach('file', path.join(__dirname, '/../../utils/fixtures/media/sample_640x360.mp4'))
        .expect(201);

      media.push(new URL(res.body.media[0].url).pathname);

      const thumbnailRes = await request
        .put(localUtils.API.getApiQuery(`media/thumbnail/upload`))
        .set('Origin', config.get('url'))
        .expect('Content-Type', /json/)
        .field('url', res.body.media[0].url)
        .field('ref', 'updated_thumbnail_2')
        .attach('file', path.join(__dirname, '/../../utils/fixtures/images/ghosticon.jpg'))
        .expect(200);

      const thumbnailUrl = res.body.media[0].url.replace('.mp4', '_thumb.jpg');
      assert.equal(thumbnailRes.body.media[0].url, thumbnailUrl);
      assert.equal(thumbnailRes.body.media[0].ref, 'updated_thumbnail_2');

      media.push(new URL(thumbnailRes.body.media[0].url).pathname);
    });

    it('Does not overwrite an existing file when uploading a thumbnail', async function () {
      // Both the target directory and the filename come from the request, so the
      // endpoint must not delete a file that matches by name. A second upload is
      // stored under a new, unique name instead of replacing the first.
      const store = adapterManager.getAdapter('storage:media');
      const deleteSpy = sinon.spy(store, 'delete');

      const res = await request
        .post(localUtils.API.getApiQuery('media/upload'))
        .set('Origin', config.get('url'))
        .expect('Content-Type', /json/)
        .attach('file', path.join(__dirname, '/../../utils/fixtures/media/sample_640x360.mp4'))
        .expect(201);

      media.push(new URL(res.body.media[0].url).pathname);

      const first = await request
        .put(localUtils.API.getApiQuery('media/thumbnail/upload'))
        .set('Origin', config.get('url'))
        .expect('Content-Type', /json/)
        .field('url', res.body.media[0].url)
        .attach('file', path.join(__dirname, '/../../utils/fixtures/images/ghosticon.jpg'))
        .expect(200);

      media.push(new URL(first.body.media[0].url).pathname);

      // second upload targeting the same media/thumbnail name must not overwrite the first
      const second = await request
        .put(localUtils.API.getApiQuery('media/thumbnail/upload'))
        .set('Origin', config.get('url'))
        .expect('Content-Type', /json/)
        .field('url', res.body.media[0].url)
        .attach('file', path.join(__dirname, '/../../utils/fixtures/images/ghosticon.jpg'))
        .expect(200);

      media.push(new URL(second.body.media[0].url).pathname);

      assert.notEqual(
        second.body.media[0].url,
        first.body.media[0].url,
        'second thumbnail upload must be stored under a unique name, not overwrite the existing file',
      );
      assert.ok(
        deleteSpy.notCalled,
        'thumbnail upload must not delete an existing file by its caller-controlled name',
      );
    });
  });
});
