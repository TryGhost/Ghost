const { agentProvider, fixtureManager, matchers } = require('../../utils/e2e-framework');
const FormData = require('form-data');
const p = require('path');
const fsExtra = require('fs-extra');
const { promises: fs } = require('fs');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { Blob } = require('node:buffer');
const config = require('../../../core/shared/config');
const urlUtils = require('../../../core/shared/url-utils').default;
const imageTransform = require('@tryghost/image-transform');
const sharp = require('sharp');
const sinon = require('sinon');
const { mockSystemTime } = require('../../utils/clock-utils');
const { anyErrorId } = matchers;
const { imageSize } = require('../../../core/server/lib/image');
const configUtils = require('../../utils/config-utils');
const logging = require('@tryghost/logging');
const adapterManager = require('../../../core/server/services/adapter-manager').default;

const images = [];
let agent, frontendAgent, ghostServer;
/**
 *
 * @param {object} options
 * @param {Buffer} options.fileContents
 * @param {string} options.filename
 * @param {string} options.contentType
 * @param {string} [options.ref]
 * @returns
 */
const uploadImageRequest = ({ fileContents, filename, contentType, ref }) => {
  const form = new FormData();
  form.append('file', fileContents, {
    filename,
    contentType,
  });

  form.append('purpose', 'image');
  if (ref) {
    form.append('ref', ref);
  }

  return agent.post('/images/upload/').body(form);
};

/**
 *
 * @param {object} options
 * @param {string} options.path
 * @param {string} options.filename
 * @param {string} options.contentType
 * @param {string} [options.expectedFileName]
 * @param {string} [options.expectedOriginalFileName]
 * @param {string} [options.ref]
 * @param {boolean} [options.skipOriginal]
 * @returns
 */
const uploadImageCheck = async ({
  path,
  filename,
  contentType,
  expectedFileName,
  expectedOriginalFileName,
  ref,
  skipOriginal,
}) => {
  const fileContents = await fs.readFile(path);
  const { body } = await uploadImageRequest({
    fileContents,
    filename,
    contentType,
    ref,
  }).expectStatus(201);
  expectedFileName = expectedFileName || filename;

  assert.match(
    body.images[0].url,
    new RegExp(`${urlUtils.urlFor('home', true)}content/images/\\d+/\\d+/${expectedFileName}`),
  );
  assert.equal(body.images[0].ref, ref === undefined ? null : ref);

  const relativePath = body.images[0].url.replace(urlUtils.urlFor('home', true), '/');
  const filePath = config.getContentPath('images') + relativePath.replace('/content/images/', '');
  images.push(filePath);

  // Get original image path
  const originalFilePath = skipOriginal
    ? filePath
    : expectedOriginalFileName
      ? filePath.replace(expectedFileName, expectedOriginalFileName)
      : imageTransform.generateOriginalImageName(filePath);
  images.push(originalFilePath);

  // Check the image is saved to disk
  const saved = await fs.readFile(originalFilePath);

  // Check the content of the saved image:
  // - SVGs are sanitized before save, so their content is smaller or equal than the original file
  // - Non-SVGs are saved as-is, so their content should be the same as the original file
  if (contentType.includes('svg')) {
    assert.ok(saved.length <= fileContents.length);
    assert.ok(!saved.includes('<script'));
    assert.ok(!saved.includes('<foreignObject'));
    assert.ok(!saved.includes('<iframe'));
    assert.ok(!saved.includes('<embed'));
    assert.ok(!saved.includes('onclick'));
    assert.ok(!saved.includes('href'));
    assert.ok(!saved.includes('xlink:href'));
  } else {
    assert.equal(saved.length, fileContents.length);
    assert.deepEqual(saved, fileContents);
  }

  const savedResized = await fs.readFile(filePath);
  assert.ok(savedResized.length <= fileContents.length); // should always be smaller

  // Check the image is served in the frontend using the provided URL
  const { body: data } = await frontendAgent
    .get(relativePath)
    //.expect('Content-Length', savedResized.length.toString()) // not working for SVG for some reason?
    .expect('Content-Type', contentType)
    .expect(200);
  assert.equal(Buffer.from(data).length, savedResized.length);

  // Make sure we support w10
  configUtils.set('imageOptimization:contentImageSizes', {
    w10: { width: 10 },
    w1: { width: 1 },
  });

  // Check if image resizing and formatting works
  const resizedPath = relativePath.replace(
    '/content/images/',
    '/content/images/size/w10/format/webp/',
  );
  await frontendAgent.get(resizedPath).expect('Content-Type', 'image/webp').expect(200);

  const resizedFilePath = filePath.replace('/images/', '/images/size/w10/format/webp/');
  const size = await imageSize.getImageSizeFromPath(resizedFilePath);
  assert.equal(size.width, 10, 'Resized images should have a width that has actually changed');

  if (!contentType.includes('svg')) {
    // Check if image resizing without formatting works
    const resizedPath2 = relativePath.replace('/content/images/', '/content/images/size/w1/');
    await frontendAgent.get(resizedPath2).expect('Content-Type', contentType).expect(200);

    const resizedFilePath2 = filePath.replace('/images/', '/images/size/w1/');
    const size2 = await imageSize.getImageSizeFromPath(resizedFilePath2);

    // Note: we chose width 1 because the resized image bytes should be less or it is ignored
    assert.equal(size2.width, 1, 'Resized images should have a width that has actually changed');
  }

  return {
    relativePath,
    filePath,
    originalFilePath,
    fileContents,
  };
};

describe('Images API', function () {
  beforeAll(async function () {
    const agents = await agentProvider.getAgentsWithFrontend();
    agent = agents.adminAgent;
    frontendAgent = agents.frontendAgent;
    ghostServer = agents.ghostServer;
    await fixtureManager.init();
    await agent.loginAsOwner();
  });

  afterAll(async function () {
    await configUtils.restore();
    await ghostServer.stop();
  });

  afterEach(async function () {
    // Delete all images after each test
    for (const image of images) {
      try {
        await fs.unlink(image);
      } catch (e) {
        // ignore
      }
    }

    // Clean
    images.splice(0, images.length);
    sinon.restore();
  });

  it('Can upload a png', async function () {
    const originalFilePath = p.join(__dirname, '/../../utils/fixtures/images/ghost-logo.png');
    await uploadImageCheck({
      path: originalFilePath,
      filename: 'ghost-logo.png',
      contentType: 'image/png',
      ref: 'https://ghost.org/ghost-logo.png',
    });
  });

  it('Can upload a jpg', async function () {
    const originalFilePath = p.join(__dirname, '/../../utils/fixtures/images/ghosticon.jpg');
    await uploadImageCheck({
      path: originalFilePath,
      filename: 'ghosticon.jpg',
      contentType: 'image/jpeg',
    });
  });

  it('Can upload a gif', async function () {
    const originalFilePath = p.join(__dirname, '/../../utils/fixtures/images/loadingcat.gif');
    await uploadImageCheck({
      path: originalFilePath,
      filename: 'loadingcat.gif',
      contentType: 'image/gif',
    });
  });

  it('Can upload a webp', async function () {
    const originalFilePath = p.join(__dirname, '/../../utils/fixtures/images/ghosticon.webp');
    await uploadImageCheck({
      path: originalFilePath,
      filename: 'ghosticon.webp',
      contentType: 'image/webp',
    });
  });

  it('Can upload a valid svg', async function () {
    const originalFilePath = p.join(__dirname, '/../../utils/fixtures/images/ghost-logo.svg');
    await uploadImageCheck({
      path: originalFilePath,
      filename: 'ghost-logo.svg',
      contentType: 'image/svg+xml',
      skipOriginal: true,
    });
  });

  it('Can upload a svg that needs sanitization', async function () {
    const originalFilePath = p.join(
      __dirname,
      '/../../utils/fixtures/images/svg-with-unsafe-script.svg',
    );
    await uploadImageCheck({
      path: originalFilePath,
      filename: 'svg-with-unsafe-script.svg',
      contentType: 'image/svg+xml',
      skipOriginal: true,
    });
  });

  it('Sanitizes SVGs uploaded with an SVG content type and a non-SVG extension', async function () {
    const originalFilePath = p.join(
      __dirname,
      '/../../utils/fixtures/images/svg-with-unsafe-script.svg',
    );
    const fileContents = await fs.readFile(originalFilePath);
    const { body } = await uploadImageRequest({
      fileContents,
      filename: 'svg-content.png',
      contentType: 'image/svg+xml',
    }).expectStatus(201);

    const relativePath = body.images[0].url.replace(urlUtils.urlFor('home', true), '/');
    const filePath = config.getContentPath('images') + relativePath.replace('/content/images/', '');
    const originalImagePath = imageTransform.generateOriginalImageName(filePath);
    images.push(filePath, originalImagePath);

    for (const savedPath of [filePath, originalImagePath]) {
      const saved = await fs.readFile(savedPath, 'utf8');
      assert.ok(!saved.includes('<script'), `${savedPath} should not contain a <script> tag`);
    }
  });

  it('Errors when uploading a non-SVG with an SVG content type', async function () {
    const originalFilePath = p.join(__dirname, '/../../utils/fixtures/images/ghost-logo.png');
    const fileContents = await fs.readFile(originalFilePath);
    await uploadImageRequest({
      fileContents,
      filename: 'ghost-logo.png',
      contentType: 'image/svg+xml',
    })
      .expectStatus(415)
      .matchBodySnapshot({
        errors: [
          {
            id: anyErrorId,
            message: 'Please select a valid SVG image',
          },
        ],
      });
  });

  it('Errors when uploading an invalid SVG', async function () {
    const originalFilePath = p.join(__dirname, '/../../utils/fixtures/images/svg-malformed.svg');
    const fileContents = await fs.readFile(originalFilePath);
    await uploadImageRequest({
      fileContents,
      filename: 'svg-malformed.svg',
      contentType: 'image/svg+xml',
    })
      .expectStatus(415)
      .matchBodySnapshot({
        errors: [
          {
            id: anyErrorId,
            message: 'Please select a valid SVG image',
          },
        ],
      });
  });

  it('Can upload a valid zipped SVG', async function () {
    const originalFilePath = p.join(__dirname, '/../../utils/fixtures/images/ghost-logo.svgz');
    await uploadImageCheck({
      path: originalFilePath,
      filename: 'ghost-logo.svgz',
      contentType: 'image/svg+xml',
      skipOriginal: true,
    });
  });

  it('Can upload a zipped svg that needs sanitization', async function () {
    const originalFilePath = p.join(
      __dirname,
      '/../../utils/fixtures/images/svgz-with-unsafe-script.svgz',
    );
    await uploadImageCheck({
      path: originalFilePath,
      filename: 'svg-with-unsafe-script.svgz',
      contentType: 'image/svg+xml',
      skipOriginal: true,
    });
  });

  it('Errors when uploading an invalid zipped SVG', async function () {
    const originalFilePath = p.join(__dirname, '/../../utils/fixtures/images/svgz-malformed.svgz');
    const fileContents = await fs.readFile(originalFilePath);
    await uploadImageRequest({
      fileContents,
      filename: 'svgz-malformed.svgz',
      contentType: 'image/svg+xml',
    })
      .expectStatus(415)
      .matchBodySnapshot({
        errors: [
          {
            id: anyErrorId,
            message: 'Please select a valid SVG image',
          },
        ],
      });
  });

  it('Can upload a square profile image', async function () {
    const originalFilePath = p.join(
      __dirname,
      '/../../utils/fixtures/images/loadingcat_square.gif',
    );
    await uploadImageCheck({
      path: originalFilePath,
      filename: 'loadingcat_square.gif',
      contentType: 'image/gif',
    });
  });

  it('Will error when filename is too long', async function () {
    const originalFilePath = p.join(__dirname, '/../../utils/fixtures/images/ghost-logo.png');
    const fileContents = await fs.readFile(originalFilePath);
    const loggingStub = sinon.stub(logging, 'warn');
    await uploadImageRequest({
      fileContents,
      filename: `${'a'.repeat(300)}.png`,
      contentType: 'image/png',
    })
      .expectStatus(400)
      .matchBodySnapshot({
        errors: [
          {
            id: anyErrorId,
          },
        ],
      });
    sinon.assert.calledOnce(loggingStub);
  });

  it('Can not upload a json file', async function () {
    const originalFilePath = p.join(__dirname, '/../../utils/fixtures/data/redirects.json');
    const fileContents = await fs.readFile(originalFilePath);
    const loggingStub = sinon.stub(logging, 'warn');
    await uploadImageRequest({
      fileContents,
      filename: 'redirects.json',
      contentType: 'application/json',
    })
      .expectStatus(415)
      .matchBodySnapshot({
        errors: [
          {
            id: anyErrorId,
          },
        ],
      });
    sinon.assert.calledOnce(loggingStub);
  });

  it('Can not upload a file without extension', async function () {
    const originalFilePath = p.join(__dirname, '/../../utils/fixtures/data/redirects.json');
    const fileContents = await fs.readFile(originalFilePath);
    const loggingStub = sinon.stub(logging, 'warn');
    await uploadImageRequest({ fileContents, filename: 'redirects', contentType: 'image/png' })
      .expectStatus(415)
      .matchBodySnapshot({
        errors: [
          {
            id: anyErrorId,
          },
        ],
      });
    sinon.assert.calledOnce(loggingStub);
  });

  it('Can not upload a json file with image mime type', async function () {
    const originalFilePath = p.join(__dirname, '/../../utils/fixtures/data/redirects.json');
    const fileContents = await fs.readFile(originalFilePath);
    const loggingStub = sinon.stub(logging, 'warn');
    await uploadImageRequest({ fileContents, filename: 'redirects.json', contentType: 'image/gif' })
      .expectStatus(415)
      .matchBodySnapshot({
        errors: [
          {
            id: anyErrorId,
          },
        ],
      });
    sinon.assert.calledOnce(loggingStub);
  });

  it('Can not upload a json file with image file extension', async function () {
    const originalFilePath = p.join(__dirname, '/../../utils/fixtures/data/redirects.json');
    const fileContents = await fs.readFile(originalFilePath);
    const loggingStub = sinon.stub(logging, 'warn');
    await uploadImageRequest({
      fileContents,
      filename: 'redirects.png',
      contentType: 'application/json',
    })
      .expectStatus(415)
      .matchBodySnapshot({
        errors: [
          {
            id: anyErrorId,
          },
        ],
      });
    sinon.assert.calledOnce(loggingStub);
  });

  it('Can upload multiple images with the same name', async function () {
    const originalFilePath = p.join(__dirname, '/../../utils/fixtures/images/ghost-logo.png');
    const originalFilePath2 = p.join(__dirname, '/../../utils/fixtures/images/ghosticon.jpg');

    await uploadImageCheck({ path: originalFilePath, filename: 'a.png', contentType: 'image/png' });
    await uploadImageCheck({
      path: originalFilePath2,
      filename: 'a.png',
      // The second upload is a JPEG stored under a .png name, and the content
      // type is read from the contents rather than the name
      contentType: 'image/jpeg',
      expectedFileName: 'a-1.png',
      expectedOriginalFileName: 'a-1_o.png',
    });
  });

  it('Logs a content hash for each saved upload', async function () {
    const pngPath = p.join(__dirname, '/../../utils/fixtures/images/ghost-logo.png');
    const jpgPath = p.join(__dirname, '/../../utils/fixtures/images/ghosticon.jpg');
    const pngContents = await fs.readFile(pngPath);
    const infoSpy = sinon.spy(logging, 'info');

    // The same image under two names, then a different image
    await uploadImageCheck({ path: pngPath, filename: 'hash-a.png', contentType: 'image/png' });
    await uploadImageCheck({ path: pngPath, filename: 'hash-b.png', contentType: 'image/png' });
    await uploadImageCheck({ path: jpgPath, filename: 'hash-c.jpg', contentType: 'image/jpeg' });

    const events = infoSpy.args
      .map(([fields]) => fields)
      .filter((fields) => fields?.event?.name === 'images.upload.saved');

    assert.equal(events.length, 3);
    assert.equal(events[0].sha256, crypto.createHash('sha256').update(pngContents).digest('hex'));
    assert.equal(events[0].bytes, pngContents.length);
    assert.match(events[0].url, /\/content\/images\/\d+\/\d+\/hash-a\.png$/);
    assert.equal(events[1].sha256, events[0].sha256);
    assert.match(events[1].url, /\/hash-b\.png$/);
    assert.notEqual(events[2].sha256, events[0].sha256);
  });

  it('Does not log a content hash when saving the original image fails', async function () {
    const store = adapterManager.getAdapter('storage:images');
    const saveStub = sinon.stub(store, 'save');
    saveStub.callsFake(async function (file) {
      if (file.name.endsWith('_o.png')) {
        throw new Error('Original save failed');
      }
      const url = await saveStub.wrappedMethod.call(this, ...arguments);
      images.push(config.getContentPath('images') + url.replace('/content/images/', ''));
      return url;
    });
    sinon.stub(logging, 'error');
    const infoSpy = sinon.spy(logging, 'info');

    await uploadImageRequest({
      fileContents: await fs.readFile(
        p.join(__dirname, '/../../utils/fixtures/images/ghost-logo.png'),
      ),
      filename: 'original-fails.png',
      contentType: 'image/png',
    }).expectStatus(500);

    assert.equal(saveStub.callCount, 2);
    assert.ok(!infoSpy.args.some(([fields]) => fields?.event?.name === 'images.upload.saved'));
  });

  it('Can upload image with number suffix', async function () {
    const originalFilePath = p.join(__dirname, '/../../utils/fixtures/images/ghost-logo.png');
    await uploadImageCheck({
      path: originalFilePath,
      filename: 'a-2.png',
      contentType: 'image/png',
    });
  });

  it('Trims _o suffix from uploaded files', async function () {
    const originalFilePath = p.join(__dirname, '/../../utils/fixtures/images/ghost-logo.png');
    await uploadImageCheck({
      path: originalFilePath,
      filename: 'a-3_o.png',
      contentType: 'image/png',
      expectedFileName: 'a-3.png',
      expectedOriginalFileName: 'a-3_o.png',
    });
  });

  it('Can use _o in uploaded file name, as long as it is not at the end', async function () {
    const originalFilePath = p.join(__dirname, '/../../utils/fixtures/images/ghost-logo.png');
    await uploadImageCheck({
      path: originalFilePath,
      filename: 'a_o-3.png',
      contentType: 'image/png',
      expectedFileName: 'a_o-3.png',
      expectedOriginalFileName: 'a_o-3_o.png',
    });
  });

  it('Can upload around midnight of month change', async function () {
    const clock = mockSystemTime(new Date(2022, 0, 31, 23, 59, 59));
    assert.equal(new Date().getMonth(), 0);

    const originalFilePath = p.join(__dirname, '/../../utils/fixtures/images/ghost-logo.png');

    // Delay the first original file upload by 400ms to force race condition
    const store = adapterManager.getAdapter('storage:images');
    const saveStub = sinon.stub(store, 'save');
    let calls = 0;
    saveStub.callsFake(async function (file) {
      if (file.name.includes('_o')) {
        calls += 1;
        if (calls === 1) {
          clock.tick(5000);
          assert.equal(new Date().getMonth(), 1);
        }
      }
      return saveStub.wrappedMethod.call(this, ...arguments);
    });
    await uploadImageCheck({ path: originalFilePath, filename: 'a.png', contentType: 'image/png' });
    clock.restore();
  });

  it('Does not try to delete non-existing file upon invalid request', async function () {
    sinon.stub(logging, 'error');
    const unlinkStub = sinon.stub(fsExtra, 'unlink');

    await agent
      .post('/images/upload/')
      .body(JSON.stringify({}))
      .expectStatus(415)
      .matchBodySnapshot({
        errors: [
          {
            id: anyErrorId,
          },
        ],
      });

    // We didn't upload an image, so we shouldn't have called unlink
    sinon.assert.notCalled(unlinkStub);
  });

  it('Errors when trying to upload invalid form body', async function () {
    sinon.stub(logging, 'error');

    await agent
      .post('/images/upload/')
      .header('Content-Type', 'multipart/form-data')
      .body(new FormData())
      .expectStatus(400)
      .matchBodySnapshot({
        errors: [
          {
            id: anyErrorId,
          },
        ],
      });
  });

  it('Errors when image request body is broken', async function () {
    // Manually construct a broken request body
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
    await agent
      .post('/images/upload/')
      .header('Content-Type', 'multipart/form-data; boundary=boundary')
      .body(brokenDataBlob)
      .expectStatus(400)
      .matchBodySnapshot({
        errors: [
          {
            id: anyErrorId,
          },
        ],
      });
  });

  it('Errors when image request body is broken #2', async function () {
    // Manually construct a broken request body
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
    await agent
      .post('/images/upload/')
      .header('Content-Type', 'multipart/form-data; boundary=boundary')
      .body(brokenDataBlob)
      .expectStatus(400)
      .matchBodySnapshot({
        errors: [
          {
            id: anyErrorId,
          },
        ],
      });
  });

  it('Passes the content type to the storage adapter when uploading a GIF', async function () {
    const store = adapterManager.getAdapter('storage:images');
    const saveSpy = sinon.spy(store, 'save');

    const originalFilePath = p.join(__dirname, '/../../utils/fixtures/images/loadingcat.gif');
    const fileContents = await fs.readFile(originalFilePath);
    const { body } = await uploadImageRequest({
      fileContents,
      filename: 'loadingcat.gif',
      contentType: 'image/gif',
    }).expectStatus(201);

    const relativePath = body.images[0].url.replace(urlUtils.urlFor('home', true), '/');
    const filePath = config.getContentPath('images') + relativePath.replace('/content/images/', '');
    images.push(filePath);
    images.push(imageTransform.generateOriginalImageName(filePath));

    assert.ok(saveSpy.called, 'save() should have been called');
    const fileArg = saveSpy.firstCall.args[0];
    assert.equal(
      fileArg.type,
      'image/gif',
      'save() should receive the correct content type for image files',
    );
  });

  it('Does not return HTTP 500 when image processing fails', async function () {
    sinon.stub(sharp.prototype, 'toBuffer').rejects(new Error('Image processing failed'));

    const originalFilePath = p.join(__dirname, '/../../utils/fixtures/images/ghost-logo.png');
    const fileContents = await fs.readFile(originalFilePath);

    const loggingStub = sinon.stub(logging, 'warn');
    await uploadImageRequest({ fileContents, filename: 'test.png', contentType: 'image/png' })
      .expectStatus(400)
      .matchBodySnapshot({
        errors: [
          {
            id: anyErrorId,
          },
        ],
      });
    sinon.assert.calledOnce(loggingStub);
  });
});
