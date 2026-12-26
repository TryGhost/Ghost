const tpl = require('@tryghost/tpl');
const errors = require('@tryghost/errors');
const urlUtils = require('../../../../shared/url-utils').default;

const messages = {
  pageNotFound: 'Page not found.',
};

/**
 * @description Middleware, which validates and interprets the page param e.g. /page/1
 * @param {Object} req
 * @param {Object} res
 * @param {Function} next
 * @param {number} page
 * @returns {*}
 */
module.exports = function handlePageParam(req, res, next, page) {
  // routeKeywords.page: 'page'
  const pageRegex = new RegExp('/page/(.*)?/');

  page = parseInt(page, 10);

  if (page === 1) {
    // CASE: page 1 is an alias for the collection index, do a permanent 301 redirect
    const [path, ...query] = req.originalUrl.split('?');
    const redirectUrl = [path.replace(pageRegex, '/'), ...query].join('?');
    return urlUtils.redirect301(res, redirectUrl);
  } else if (page < 1 || isNaN(page)) {
    return next(
      new errors.NotFoundError({
        message: tpl(messages.pageNotFound),
      }),
    );
  } else {
    req.params.page = page;
    return next();
  }
};
