const fs = require('fs-extra');
const path = require('path');
const config = require('../../../../shared/config');
const urlUtils = require('../../../../shared/url-utils').default;
const tpl = require('@tryghost/tpl');
const errors = require('@tryghost/errors');
const settingsCache = require('../../../../shared/settings-cache');
const privateSiteAccess = require('../../../../shared/private-site-access');
const staticTheme = require('../../../web/middleware/static-theme');
// routeKeywords.private: 'private'
const privateRoute = '/private/';

const messages = {
  pageNotFound: 'Page not found.',
  wrongAccessCode: 'Incorrect access code.',
};

function getRedirectUrl(query) {
  try {
    const redirect = decodeURIComponent(query.r || '/');
    const parsedUrl = new URL(redirect, config.get('url'));
    const pathname = parsedUrl.pathname;
    const search = parsedUrl.search;

    const base = new URL(config.get('url'));
    const target = new URL(pathname, config.get('url'));
    // Make sure we don't redirect outside of the instance
    if (target.host !== base.host) {
      return '/';
    }
    // Preserve query string (e.g., UTM parameters)
    return pathname + search;
  } catch (e) {
    return '/';
  }
}

function authenticatePrivateSession(req, res, next) {
  // A grant in the header opens this request only, without starting a session
  if (privateSiteAccess.hasAccess(req) || privateSiteAccess.hasGrantHeader(req)) {
    return next();
  } else {
    let redirectUrl = urlUtils.urlFor({ relativeUrl: privateRoute });
    redirectUrl += '?r=' + encodeURIComponent(req.url);

    return res.redirect(redirectUrl);
  }
}

const privateBlogging = {
  checkIsPrivate: privateSiteAccess.loadSession,

  filterPrivateRoutes: function filterPrivateRoutes(req, res, next) {
    // If this site is not in private mode, skip
    if (!res.isPrivateBlog) {
      return next();
    }

    // CASE: this is the /private/ page, continue (allow this to be rendered)
    if (req.path === `${privateRoute}`) {
      return next();
    }

    // CASE: theme files under /assets/ need no session, so a page shown elsewhere can load its styles
    if ((req.method === 'GET' || req.method === 'HEAD') && staticTheme.isThemeAsset(req.path)) {
      return staticTheme.serveThemeAsset(req, res, next);
    }

    // CASE: this is the robots.txt file, serve a special private version
    if (req.path === '/robots.txt') {
      return fs.readFile(path.resolve(__dirname, '../', 'robots.txt'), function readFile(err, buf) {
        if (err) {
          return next(err);
        }

        res.writeHead(200, {
          'Content-Type': 'text/plain',
          'Content-Length': buf.length,
          'Cache-Control': 'public, max-age=' + config.get('caching:robotstxt:maxAge'),
        });

        res.end(buf);
      });
    }

    // CASE: Allow private RSS feed urls.
    // If the path matches the private rss feed URL we rewrite the url. Even Express uses rewriting when using `app.use()`.
    const isPrivateRSS = new RegExp(`/${settingsCache.get('public_hash')}/rss(/)?$`);
    if (isPrivateRSS.test(req.path)) {
      req.url = req.url.replace(settingsCache.get('public_hash') + '/', '');
      return next();
    }

    // NOTE: Redirect to /private if the session does not exist.
    authenticatePrivateSession(req, res, function onSessionVerified() {
      // CASE: RSS is disabled for private blogging e.g. they create overhead
      if (req.path.match(/\/rss\/$/)) {
        return next(
          new errors.NotFoundError({
            message: tpl(messages.pageNotFound),
          }),
        );
      }

      next();
    });
  },

  exchangeGrant: function exchangeGrant(req, res, next) {
    if (!res.isPrivateBlog || !privateSiteAccess.grantAccessWithGrant(req, req.query.grant)) {
      return next();
    }

    if (req.secure) {
      // Partitioned keeps the session working in a frame on another site
      req.sessionOptions.partitioned = true;
    } else {
      // SameSite=None needs Secure, so a site on http gets Lax
      req.sessionOptions.sameSite = 'lax';
    }

    res.set('Cache-Control', 'no-store');
    return res.redirect(urlUtils.urlFor({ relativeUrl: getRedirectUrl(req.query) }));
  },

  // A call to /private/ after a session is verified redirects to r, or home without it
  redirectPrivateToHomeIfLoggedIn: function redirectPrivateToHomeIfLoggedIn(req, res, next) {
    if (!res.isPrivateBlog) {
      return res.redirect(urlUtils.urlFor('home', true));
    }

    if (!privateSiteAccess.hasAccess(req)) {
      return next();
    }

    if (req.query && req.query.r) {
      return res.redirect(urlUtils.urlFor({ relativeUrl: getRedirectUrl(req.query) }));
    }

    return res.redirect(urlUtils.urlFor('home', true));
  },

  doLoginToPrivateSite: function doLoginToPrivateSite(req, res, next) {
    // if errors have been generated from the previous call
    if (res.error) {
      return next();
    }

    const submittedAccessCode = req.body && req.body.password;
    const forward = getRedirectUrl(req.query);

    if (privateSiteAccess.grantAccess(req, submittedAccessCode)) {
      return res.redirect(urlUtils.urlFor({ relativeUrl: forward }));
    } else {
      res.error = {
        message: tpl(messages.wrongAccessCode),
      };
      return next();
    }
  },

  /**
   * We should never render a 404 error for private sites, as these can leak information
   */
  handle404: function handle404(err, req, res, next) {
    // CASE: not a private site, skip to next handler
    if (!res.isPrivateBlog) {
      return next(err);
    }

    // CASE: not a private 404, something else went wrong, show an error
    if (err.statusCode !== 404) {
      return next(err);
    }

    // CASE: 404 - redirect this page back to /private/ if the user isn't verified
    return authenticatePrivateSession(req, res, function onSessionVerified() {
      // CASE: User is logged in, render an error
      return next(err);
    });
  },
};

module.exports = privateBlogging;
