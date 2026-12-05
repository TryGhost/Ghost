const path = require('path');
const debug = require('@tryghost/debug')('services:routing:renderer:renderer');
const { IncorrectUsageError } = require('@tryghost/errors');
const setContext = require('./context');
const templates = require('./templates');
const tpl = require('@tryghost/tpl');
const messages = {
  couldNotReadFile: 'Could not read file {file}',
  layoutCycle: {
    message: 'Theme template error: recursive layout inheritance: {layouts}.',
    context: 'The {{!< layout}} declarations form a loop: {layouts}.',
    help: 'Change the {{!< …}} declarations in these templates so the layout chain ends at a layout without one.',
  },
};

/**
 * Maps express-hbs render failures to theme errors. Messages are shown to visitors,
 * so they must not contain absolute server paths.
 */
function themeRenderError(err) {
  if (err.code === 'ENOENT') {
    return new IncorrectUsageError({
      message: tpl(messages.couldNotReadFile, { file: path.basename(err.path) }),
    });
  }

  if (err.code === 'LAYOUT_CYCLE') {
    // express-hbs names the layouts relative to the theme; err.layouts holds absolute paths
    const layouts = err.message.replace(/^Recursive layout inheritance:\s*/, '');
    return new IncorrectUsageError({
      statusCode: 500,
      code: err.code,
      message: tpl(messages.layoutCycle.message, { layouts }),
      context: tpl(messages.layoutCycle.context, { layouts }),
      help: tpl(messages.layoutCycle.help),
      err,
    });
  }

  return err;
}

/**
 * @description Helper function to finally render the data.
 * @param {Object} req
 * @param {Object} res
 * @param {Object} data
 */
module.exports = function renderer(req, res, data) {
  // CASE: client hung up while we fetched data. Rendering into a dead socket is
  // wasted work that lengthens the queue under load. 499 = client closed request.
  if (res.destroyed && !res.writableEnded) {
    debug('Client gone before render, skipping: ' + req.originalUrl);
    res.statusCode = 499;
    // end() anyway: the request queue only frees a slot on res.end()
    res.end();
    return;
  }

  // Set response context
  setContext(req, res, data);

  // Set template
  templates.setTemplate(req, res, data);

  debug('Rendering template: ' + res._template + ' for: ' + req.originalUrl);
  debug('res.locals', res.locals);

  // CASE: You can set the content type of the page in your routes.yaml file
  if (res.routerOptions && res.routerOptions.contentType) {
    if (res.routerOptions.templates.indexOf(res._template) !== -1) {
      res.type(res.routerOptions.contentType);
    }
  }

  // Render Call
  res.render(res._template, data, function (err, html) {
    if (err) {
      return req.next(themeRenderError(err));
    }

    // The render itself can take seconds; the client may have gone in the meantime.
    if (res.destroyed && !res.writableEnded) {
      debug('Client gone during render, discarding: ' + req.originalUrl);
      res.statusCode = 499;
      res.end();
      return;
    }

    // CASE: a {{#get}} or {{#collection}} helper aborted during rendering, so the
    // page contains fallback content — cap public caching at 60s so the broken page recovers quickly.
    if (res.locals?.degradedRender) {
      const cacheControl = res.get('Cache-Control') || '';
      if (cacheControl.includes('public') && !/no-store|no-cache|private/.test(cacheControl)) {
        const maxAgeMatch = cacheControl.match(/max-age=(\d+)/);
        const maxAge = Math.min(60, maxAgeMatch ? parseInt(maxAgeMatch[1], 10) : 60);
        res.set('Cache-Control', `public, max-age=${maxAge}`);
      }
      res.set('X-Ghost-Degraded-Render', 'aborted-get-helper');
    }

    res.send(html);
  });
};
