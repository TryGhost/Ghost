import * as errors from '@tryghost/errors';
import { json, type Request, type RequestHandler } from 'express';

type ParseJsonBodyOptions = Readonly<{ limit: string }>;

export function hasBody(req: Request): boolean {
  const length = req.headers['content-length'];
  if (length !== undefined) {
    return Number(length) > 0;
  }
  return req.headers['transfer-encoding'] !== undefined;
}

/**
 * Parses JSON request bodies and refuses any other body with a 415, rather than
 * leaving `req.body` empty for a handler to fail on later.
 */
export const parseJsonBody = ({ limit }: ParseJsonBodyOptions): RequestHandler => {
  const parse = json({ limit });

  return function parseJsonBodyMw(req, res, next) {
    if (!hasBody(req) || req.is('application/json')) {
      return parse(req, res, next);
    }

    return next(
      new errors.UnsupportedMediaTypeError({
        message: 'Request body must be JSON, sent with a Content-Type of application/json.',
      }),
    );
  };
};
