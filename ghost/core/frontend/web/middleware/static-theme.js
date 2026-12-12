const path = require('path');
const errors = require('@tryghost/errors');
const config = require('../../../shared/config');
const themeEngine = require('../../services/theme-engine');
const express = require('../../../shared/express');

// Extensionless files fetched from fixed paths, served with an explicit Content-Type
const EXTENSIONLESS_FILES = new Map([
  ['/.well-known/apple-app-site-association', 'application/json'],
  ['/.well-known/apple-developer-merchantid-domain-association', 'text/plain'],
]);

const DENIED_FILE_TYPES = ['.hbs', '.md', '.json', '.lock', '.log'];
const DENIED_FILES = ['gulpfile.js', 'gruntfile.js'];
const ALLOWED_FILES = ['manifest.json', 'assetlinks.json'];
const ALLOWED_PATH = '/assets/';

/**
 * Copy from:
 * https://github.com/pillarjs/send/blob/b69cbb3dc4c09c37917d08a4c13fcd1bac97ade5/index.js#L987-L1003
 *
 * Allows V8 to only deoptimize this fn instead of all
 * of send().
 *
 * @param {string} filePath
 * @returns {string|number} returns -1 number if decode decodeURIComponent throws
 */
function decode(filePath) {
  try {
    return decodeURIComponent(filePath);
  } catch (err) {
    return -1;
  }
}

/**
 * @param {string} normalizedPath - already decoded and normalized
 * @returns {boolean}
 */
function isDeniedFile(normalizedPath) {
  const ext = path.extname(normalizedPath);
  const base = path.basename(normalizedPath);

  return DENIED_FILES.includes(base) || DENIED_FILE_TYPES.includes(ext);
}

/**
 * @param {string} normalizedPath - already decoded and normalized
 * @returns {boolean}
 */
function isAllowedFile(normalizedPath) {
  const ext = path.extname(normalizedPath);
  const base = path.basename(normalizedPath);

  // .hbs files are never allowed, even in /assets/
  return (
    ALLOWED_FILES.includes(base) || (normalizedPath.startsWith(ALLOWED_PATH) && ext !== '.hbs')
  );
}

/**
 * @param {string} requestPath
 * @returns {boolean} whether the path names a file in the theme's /assets/ folder
 */
function isThemeAsset(requestPath) {
  const decodedPath = decode(requestPath.toLowerCase());
  if (decodedPath === -1) {
    return false;
  }

  const normalizedPath = path.normalize(decodedPath);
  const ext = path.extname(normalizedPath);

  return normalizedPath.startsWith(ALLOWED_PATH) && Boolean(ext) && ext !== '.hbs';
}

/**
 * Check if a file path should fall through to the next middleware
 * This is used for files that Ghost generates dynamically (like sitemaps) or provides defaults for (like robots.txt)
 * @param {string} filePath - The request path to check
 * @returns {boolean} - True if the file should fall through to the next middleware
 */
function isFallthroughFile(filePath) {
  const fallthroughFiles = [
    '/.well-known/llms-full.txt',
    '/.well-known/llms.txt',
    '/llms-full.txt',
    '/llms.txt',
    '/robots.txt',
    '/sitemap.xml',
    '/sitemap.xsl',
  ];

  if (fallthroughFiles.includes(filePath)) {
    return true;
  }

  // Match sitemap-{type}.xml and sitemap-{type}-{page}.xml for paginated sitemaps
  // e.g., /sitemap-posts.xml, /sitemap-posts-2.xml, /sitemap-tags-3.xml
  if (/^\/sitemap-(posts|pages|tags|authors|users)(-\d+)?\.xml$/.test(filePath)) {
    return true;
  }

  return false;
}

function forwardToExpressStatic(req, res, next, options = {}) {
  if (!themeEngine.getActive()) {
    return next();
  }

  // We allow robots.txt to fall through to the next middleware, so that we can return our default robots.txt
  // We also allow sitemap.xml and sitemap-:resource.xml to fall through so that we can serve our defaults if they're not found in the theme
  const fallthrough = isFallthroughFile(req.path);

  express.serveStatic(
    themeEngine.getActive().path,
    Object.assign(
      {
        // @NOTE: the maxAge config passed below are in milliseconds and the config
        //        is specified in seconds. See https://github.com/expressjs/serve-static/issues/150 for more context
        maxAge: config.get('caching:theme:maxAge') * 1000,
        fallthrough,
      },
      options,
    ),
  )(req, res, next);
}

function staticTheme() {
  return function denyStatic(req, res, next) {
    const contentType = EXTENSIONLESS_FILES.get(req.path);
    if (contentType) {
      return forwardToExpressStatic(req, res, next, {
        setHeaders(response) {
          response.setHeader('Content-Type', contentType);
        },
      });
    }

    const decodedPath = decode(req.path.toLowerCase());
    if (decodedPath === -1) {
      return next();
    }

    const normalizedPath = path.normalize(decodedPath);

    if (!path.extname(normalizedPath)) {
      return next();
    }

    if (isAllowedFile(normalizedPath)) {
      return forwardToExpressStatic(req, res, next);
    }

    if (isDeniedFile(normalizedPath)) {
      return next();
    }

    return forwardToExpressStatic(req, res, next);
  };
}

// Serves a file from the theme's /assets/ folder. Anything else ends in a 404, never a rendered page.
function serveThemeAsset(req, res, next) {
  if (!isThemeAsset(req.path) || !themeEngine.getActive()) {
    return next(new errors.NotFoundError());
  }

  return forwardToExpressStatic(req, res, next);
}

module.exports = staticTheme;
module.exports.isThemeAsset = isThemeAsset;
module.exports.serveThemeAsset = serveThemeAsset;
