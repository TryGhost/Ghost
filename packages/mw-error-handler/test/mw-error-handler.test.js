const path = require('path');
const assert = require('assert/strict');
const sinon = require('sinon');

const { InternalServerError, NotFoundError } = require('@tryghost/errors');
const { cacheControlValues } = require('@tryghost/http-cache-utils');
const {
  prepareError,
  jsonErrorRenderer,
  handleHTMLResponse,
  handleJSONResponse,
  prepareErrorCacheControl,
  prepareStack,
  resourceNotFound,
  pageNotFound,
} = require('..');

describe('Prepare Error', function () {
  it('Correctly prepares a non-Ghost error', async function () {
    await new Promise((resolve) => {
      prepareError(
        new Error('test!'),
        {},
        {
          set: () => {},
        },
        (err) => {
          assert.equal(err.statusCode, 500);
          assert.equal(err.name, 'InternalServerError');
          assert.equal(err.message, 'An unexpected error occurred, please try again.');
          assert.equal(err.context, 'test!');
          assert.equal(err.code, 'UNEXPECTED_ERROR');
          assert.ok(err.stack.startsWith('Error: test!'));
          resolve();
        },
      );
    });
  });

  it('Correctly prepares a Ghost error', async function () {
    await new Promise((resolve) => {
      prepareError(
        new InternalServerError({ message: 'Handled Error', context: 'Details' }),
        {},
        {
          set: () => {},
        },
        (err) => {
          assert.equal(err.statusCode, 500);
          assert.equal(err.name, 'InternalServerError');
          assert.equal(err.message, 'Handled Error');
          assert.equal(err.context, 'Details');
          assert.ok(err.stack.startsWith('InternalServerError: Handled Error'));
          resolve();
        },
      );
    });
  });

  it('Correctly prepares a 404 error', async function () {
    const error = { message: 'Oh dear', statusCode: 404 };

    await new Promise((resolve) => {
      prepareError(
        error,
        {},
        {
          set: () => {},
        },
        (err) => {
          assert.equal(err.statusCode, 404);
          assert.equal(err.name, 'NotFoundError');
          assert.ok(err.stack.startsWith('NotFoundError: Resource could not be found'));
          assert.equal(err.hideStack, true);
          resolve();
        },
      );
    });
  });

  it('Correctly prepares an error array', async function () {
    await new Promise((resolve) => {
      prepareError(
        [new Error('test!')],
        {},
        {
          set: () => {},
        },
        (err) => {
          assert.equal(err.statusCode, 500);
          assert.equal(err.name, 'InternalServerError');
          assert.ok(err.stack.startsWith('Error: test!'));
          resolve();
        },
      );
    });
  });

  it('Correctly prepares a handlebars error', async function () {
    const error = new Error('obscure handlebars message!');

    error.stack += '\n';
    error.stack += path.join('node_modules', 'handlebars', 'something');

    await new Promise((resolve) => {
      prepareError(
        error,
        {},
        {
          set: () => {},
        },
        (err) => {
          assert.equal(err.statusCode, 400);
          assert.equal(err.name, 'IncorrectUsageError');
          // TODO: consider if the message should be trusted here
          assert.equal(err.message, 'obscure handlebars message!');
          assert.ok(err.stack.startsWith('Error: obscure handlebars message!'));
          resolve();
        },
      );
    });
  });

  it('Correctly prepares an express-hbs error', async function () {
    const error = new Error('obscure express-hbs message!');

    error.stack += '\n';
    error.stack += path.join('node_modules', 'express-hbs', 'lib');

    await new Promise((resolve) => {
      prepareError(
        error,
        {},
        {
          set: () => {},
        },
        (err) => {
          assert.equal(err.statusCode, 400);
          assert.equal(err.name, 'IncorrectUsageError');
          assert.equal(err.message, 'obscure express-hbs message!');
          assert.ok(err.stack.startsWith('Error: obscure express-hbs message!'));
          resolve();
        },
      );
    });
  });

  it('Correctly prepares a known ER_WRONG_VALUE mysql2 error', async function () {
    const error = new Error('select anything from anywhere where something = anything;');

    error.stack += '\n';
    error.stack += path.join('node_modules', 'mysql2', 'lib');
    error.code = 'ER_WRONG_VALUE';
    error.sql = 'select anything from anywhere where something = anything;';
    error.sqlMessage = 'Incorrect DATETIME value: 3234234234';

    await new Promise((resolve) => {
      prepareError(
        error,
        {},
        {
          set: () => {},
        },
        (err) => {
          assert.equal(err.statusCode, 422);
          assert.equal(err.name, 'ValidationError');
          assert.equal(err.message, 'Invalid value');
          // The raw driver message contains the generated SQL, so it must
          // not be exposed to clients via context.
          assert.equal(err.context, undefined);
          assert.equal(err.code, 'ER_WRONG_VALUE');
          assert.equal(err.sqlErrorCode, 'ER_WRONG_VALUE');
          assert.equal(err.sql, 'select anything from anywhere where something = anything;');
          assert.equal(err.sqlMessage, 'Incorrect DATETIME value: 3234234234');
          resolve();
        },
      );
    });
  });

  it('Correctly prepares an unknown mysql2 error', async function () {
    const error = new Error('select anything from anywhere where something = anything;');

    error.stack += '\n';
    error.stack += path.join('node_modules', 'mysql2', 'lib');
    error.code = 'ER_BAD_FIELD_ERROR';
    error.sql = 'select anything from anywhere where something = anything;';
    error.sqlMessage = 'Incorrect value: erororoor';

    await new Promise((resolve) => {
      prepareError(
        error,
        {},
        {
          set: () => {},
        },
        (err) => {
          assert.equal(err.statusCode, 500);
          assert.equal(err.name, 'InternalServerError');
          assert.equal(err.message, 'An unexpected error occurred, please try again.');
          assert.equal(err.code, 'UNEXPECTED_ERROR');
          assert.equal(err.sqlErrorCode, 'ER_BAD_FIELD_ERROR');
          assert.equal(err.sql, 'select anything from anywhere where something = anything;');
          assert.equal(err.sqlMessage, 'Incorrect value: erororoor');
          resolve();
        },
      );
    });
  });
});

describe('Prepare Stack', function () {
  it('Correctly prepares the stack for an error', async function () {
    await new Promise((resolve) => {
      prepareStack(new Error('test!'), {}, {}, (err) => {
        // Includes "Stack Trace" text prepending human readable trace
        assert.ok(err.stack.startsWith('Error: test!\nStack Trace:'));
        resolve();
      });
    });
  });
});

describe('Prepare Error Cache Control', function () {
  it('Sets private cache control by default', async function () {
    const res = {
      set: sinon.spy(),
    };
    await new Promise((resolve) => {
      prepareErrorCacheControl()(new Error('generic error'), {}, res, () => {
        assert(res.set.calledOnce);
        assert(
          res.set.calledWith({
            'Cache-Control': cacheControlValues.private,
          }),
        );
        resolve();
      });
    });
  });

  it('Sets private cache-control header for user-specific 404 responses', async function () {
    const req = {
      method: 'GET',
      get: (header) => {
        if (header === 'authorization') {
          return 'Basic YWxhZGRpbjpvcGVuc2VzYW1l';
        }
      },
    };
    const res = {
      set: sinon.spy(),
    };
    await new Promise((resolve) => {
      prepareErrorCacheControl()(new NotFoundError(), req, res, () => {
        assert(res.set.calledOnce);
        assert(
          res.set.calledWith({
            'Cache-Control': cacheControlValues.private,
          }),
        );
        resolve();
      });
    });
  });

  it('Sets noCache cache-control header for non-user-specific 404 responses', async function () {
    const req = {
      method: 'GET',
      get: () => {
        return false;
      },
    };
    const res = {
      set: sinon.spy(),
      get: () => {
        return false;
      },
    };
    await new Promise((resolve) => {
      prepareErrorCacheControl()(new NotFoundError(), req, res, () => {
        assert(res.set.calledOnce);
        assert(
          res.set.calledWith({
            'Cache-Control': cacheControlValues.noCacheDynamic,
          }),
        );
        resolve();
      });
    });
  });
});

describe('Error renderers', function () {
  it('Renders JSON', async function () {
    await new Promise((resolve) => {
      jsonErrorRenderer(
        new Error('test!'),
        {},
        {
          json: (data) => {
            assert.equal(data.errors.length, 1);
            assert.equal(data.errors[0].message, 'test!');
            resolve();
          },
        },
        () => {},
      );
    });
  });

  it('Handles unknown errors when preparing user message', async function () {
    await new Promise((resolve) => {
      jsonErrorRenderer(
        new RangeError('test!'),
        {
          frameOptions: {
            docName: 'oembed',
            method: 'read',
          },
        },
        {
          json: (data) => {
            assert.equal(data.errors.length, 1);
            assert.equal(data.errors[0].message, 'Unknown error - RangeError, cannot read oembed.');
            assert.equal(data.errors[0].context, 'test!');
            resolve();
          },
        },
        () => {},
      );
    });
  });

  it('Keeps the raw message of an unexpected error out of the response', function () {
    for (const req of [{}, { frameOptions: { docName: 'posts', method: 'browse' } }]) {
      let prepared;
      prepareError(new Error('connect ECONNREFUSED 10.0.0.5:3306'), req, {}, (err) => {
        prepared = err;
      });
      // Sentry titles the issue from this context, so it stays on the error.
      assert.equal(prepared.context, 'connect ECONNREFUSED 10.0.0.5:3306');

      let body;
      jsonErrorRenderer(prepared, req, { json: (data) => (body = data) }, () => {});
      assert.equal(body.errors[0].code, 'UNEXPECTED_ERROR');
      assert.doesNotMatch(JSON.stringify(body), /10\.0\.0\.5/);
    }
  });

  it('Uses templates when required', async function () {
    await new Promise((resolve) => {
      jsonErrorRenderer(
        new InternalServerError({
          message: 'test!',
        }),
        {
          frameOptions: {
            docName: 'blog',
            method: 'browse',
          },
        },
        {
          json: (data) => {
            assert.equal(data.errors.length, 1);
            assert.equal(data.errors[0].message, 'Internal server error, cannot list blog.');
            assert.equal(data.errors[0].context, 'test!');
            resolve();
          },
        },
        () => {},
      );
    });
  });

  it('Uses defined message + context when available', async function () {
    await new Promise((resolve) => {
      jsonErrorRenderer(
        new InternalServerError({
          message: 'test!',
          context: 'Image was too large.',
        }),
        {
          frameOptions: {
            docName: 'images',
            method: 'upload',
          },
        },
        {
          json: (data) => {
            assert.equal(data.errors.length, 1);
            assert.equal(data.errors[0].message, 'Internal server error, cannot upload image.');
            assert.equal(data.errors[0].context, 'test! Image was too large.');
            resolve();
          },
        },
        () => {},
      );
    });
  });

  it('Exports the HTML renderer', function () {
    const renderer = handleHTMLResponse({
      errorHandler: () => {},
    });

    assert.equal(renderer.length, 4);
  });

  it('Exports the JSON renderer', function () {
    const renderer = handleJSONResponse({
      errorHandler: () => {},
    });

    assert.equal(renderer.length, 5);
  });
});

describe('Resource Not Found', function () {
  it('Returns 404 Not Found Error for a generic case', async function () {
    await new Promise((resolve) => {
      resourceNotFound({}, {}, (error) => {
        assert.equal(error.statusCode, 404);
        assert.equal(error.message, 'Resource not found');
        resolve();
      });
    });
  });

  it('Returns 404 Not Found Error whatever the accept-version header says', async function () {
    for (const acceptVersion of ['foo', 'v3.9', 'v4.8', 'v4.3']) {
      const req = { headers: { 'accept-version': acceptVersion } };
      const res = { locals: { safeVersion: '4.3' } };

      await new Promise((resolve) => {
        resourceNotFound(req, res, (error) => {
          assert.equal(error.statusCode, 404, acceptVersion);
          assert.equal(error.message, 'Resource not found', acceptVersion);
          resolve();
        });
      });
    }
  });

  describe('pageNotFound', function () {
    it('returns 404 with special message when message not set', async function () {
      await new Promise((resolve) => {
        pageNotFound({}, {}, (error) => {
          assert.equal(error.statusCode, 404);
          assert.equal(error.message, 'Page not found');
          resolve();
        });
      });
    });

    it('returns 404 with special message even if message is set', async function () {
      await new Promise((resolve) => {
        pageNotFound({ message: 'uh oh' }, {}, (error) => {
          assert.equal(error.statusCode, 404);
          assert.equal(error.message, 'Page not found');
          resolve();
        });
      });
    });
  });
});

