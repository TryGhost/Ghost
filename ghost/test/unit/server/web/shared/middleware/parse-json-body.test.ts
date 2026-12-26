import express, { type ErrorRequestHandler, type Express } from 'express';
import request from 'supertest';
import { parseJsonBody } from '../../../../../../core/server/web/shared/middleware/parse-json-body';

describe('parseJsonBody middleware', function () {
  const createApp = (...args: Parameters<typeof parseJsonBody>): Express => {
    const app = express();
    app.use(parseJsonBody(...args));
    app.use((req, res) => res.json({ body: req.body ?? null }));
    const handleError: ErrorRequestHandler = (err, _req, res, _next) => {
      res.status(err.statusCode ?? err.status ?? 500).json({ type: err.errorType ?? err.type });
    };
    app.use(handleError);
    return app;
  };

  it('parses a JSON body', async function () {
    const { body } = await request(createApp({ limit: '100kb' }))
      .post('/')
      .send({ hello: 'world' })
      .expect(200);

    expect(body).toEqual({ body: { hello: 'world' } });
  });

  it('parses a JSON body with a charset', async function () {
    await request(createApp({ limit: '100kb' }))
      .post('/')
      .set('Content-Type', 'application/json; charset=utf-8')
      .send('{"hello":"world"}')
      .expect(200, { body: { hello: 'world' } });
  });

  it('passes a request without a body', async function () {
    await request(createApp({ limit: '100kb' }))
      .post('/')
      .expect(200, { body: {} });
  });

  it('passes an empty body without a content type', async function () {
    await request(createApp({ limit: '100kb' }))
      .post('/')
      .set('Content-Length', '0')
      .expect(200, { body: {} });
  });

  it('refuses a form-encoded body', async function () {
    await request(createApp({ limit: '100kb' }))
      .post('/')
      .type('form')
      .send({ hello: 'world' })
      .expect(415, { type: 'UnsupportedMediaTypeError' });
  });

  it('refuses a JSON string sent as text', async function () {
    await request(createApp({ limit: '100kb' }))
      .post('/')
      .set('Content-Type', 'text/plain')
      .send('{"hello":"world"}')
      .expect(415, { type: 'UnsupportedMediaTypeError' });
  });

  it('refuses a multipart body', async function () {
    await request(createApp({ limit: '100kb' }))
      .post('/')
      .attach('file', Buffer.from('hello'), 'hello.txt')
      .expect(415, { type: 'UnsupportedMediaTypeError' });
  });

  it('still enforces the size limit', async function () {
    await request(createApp({ limit: '1kb' }))
      .post('/')
      .send({ padding: 'x'.repeat(2048) })
      .expect(413);
  });
});
