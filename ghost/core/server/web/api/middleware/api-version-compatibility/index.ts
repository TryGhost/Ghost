import ghostVersion from '@tryghost/version';
import type { RequestHandler } from 'express';

/**
 * Set Content-Version on the response.
 *
 * Ghost ignores the request's Accept-Version header, so responses must not vary on it:
 * clients that send a new value with every request would miss the cache each time.
 */
export const contentVersion: RequestHandler = (req, res, next) => {
  res.header('Content-Version', `v${ghostVersion.safe}`);

  next();
};

export { versionRewrites } from './mw-version-rewrites';
export { legacyApiPathMatch } from './legacy-api-path-match';
