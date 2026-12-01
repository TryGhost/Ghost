const debug = require('@tryghost/debug')('api:endpoints:utils:permissions');
const _ = require('lodash');
const permissions = require('../../../auth/permissions');
const tpl = require('@tryghost/tpl');
const errors = require('@tryghost/errors');
const { capabilityKey } = require('../../../auth/policy/capabilities');
const { scopeRefusal } = require('../../../auth/policy/authorize');
const { appNotAllowed } = require('../../../auth/policy/app-refusals');

const messages = {
  noPermissionToCall: 'You do not have permission to {method} {docName}',
};

/**
 * The methods an app may call although they check no permission or check their own, so the
 * scopes an app was approved for can't limit them. A method is listed here only when it is safe
 * for any app, whatever its scopes; every other such method refuses apps. A controller outside
 * the pipeline has no name to list, so it runs through `pipeline()` first, which for methods
 * written as single functions adds only this check.
 *
 * - `site.read`: the site's public config, which anyone may read without signing in: its
 *   title, description, images and accent colour, but also its URL, locale, timezone, Ghost's
 *   version, the site's UUID, whether anyone can sign up, and the browser Sentry DSN and
 *   environment where those are set
 */
const APP_UNCHECKED_ALLOWLIST = new Set(['site.read']);

/** The object type a docName names in permissions, e.g. `posts` → `post` */
const singularOf = (docName) =>
  docName.match(/ies$/) ? docName.replace(/ies$/, 'y') : docName.replace(/s$/, '');

/** The action a method checks: its name in snake_case, e.g. `exportContent` → `export_content` */
const actionOf = (method) => _.snakeCase(method);

/**
 * The permission key the standard check asks for, such as `post:browse`.
 *
 * @param {{docName: string, method: string}} apiConfig - Docname & method of API ctrl, or the
 * ones its `permissions` names in their place
 * @return {string}
 */
const permissionKey = (apiConfig) =>
  capabilityKey(singularOf(apiConfig.docName), actionOf(apiConfig.method));

/**
 * @description Handle requests, which need authentication.
 *
 * @param {Object} apiConfig - Docname & method of API ctrl
 * @param {import('@tryghost/api-framework').Frame} frame
 * @return {Promise}
 */
const nonePublicAuth = async (apiConfig, frame) => {
  debug('check admin permissions');

  const singular = singularOf(apiConfig.docName);
  const action = actionOf(apiConfig.method);
  let permissionIdentifier = frame.options.id;

  // CASE: Target ctrl can override the identifier. The identifier is the unique identifier of the target resource
  //       e.g. edit a setting -> the key of the setting
  //       e.g. edit a post -> post id from url param
  //       e.g. change user password -> user id inside of the body structure
  if (apiConfig.identifier) {
    permissionIdentifier = apiConfig.identifier(frame);
  }

  let unsafeAttrObject =
    apiConfig.unsafeAttrs && _.has(frame, `data.[${apiConfig.docName}][0]`)
      ? _.pick(frame.data[apiConfig.docName][0], apiConfig.unsafeAttrs)
      : {};

  if (apiConfig.unsafeAttrsObject) {
    unsafeAttrObject = apiConfig.unsafeAttrsObject(frame);
  }

  try {
    const permissionCheck = permissions.canThis(frame.options.context)[action][singular];
    // Scoped principals also need the route's finer scope, if it has one
    const result = await permissionCheck(
      permissionIdentifier,
      unsafeAttrObject,
      apiConfig.finerScope,
    );

    /*
     * Allow the permissions function to return a list of excluded attributes.
     * If it does, omit those attrs from the data passed through
     *
     * NOTE: excludedAttrs differ from unsafeAttrs in that they're determined by the model's permissible function,
     * and the attributes are simply excluded rather than throwing a NoPermission exception
     *
     * TODO: This is currently only needed because of the posts model and the contributor role. Once we extend the
     * contributor role to be able to edit existing tags, this concept can be removed.
     */
    if (result && result.excludedAttrs && _.has(frame, `data.[${apiConfig.docName}][0]`)) {
      frame.data[apiConfig.docName][0] = _.omit(
        frame.data[apiConfig.docName][0],
        result.excludedAttrs,
      );
    }
  } catch (err) {
    if (err instanceof errors.NoPermissionError) {
      // An app's refusal keeps its message, which names the scope the app lacks. Ghost's error
      // handler rewords a refusal of a standard action anyway, with this message as its context
      if (err.code !== 'APP_SCOPE_REQUIRED' && err.code !== 'APP_NOT_ALLOWED') {
        err.message = tpl(messages.noPermissionToCall, {
          method: action,
          docName: apiConfig.docName,
        });
      }
      throw err;
    }

    if (errors.utils.isGhostError(err)) {
      throw err;
    }

    throw new errors.InternalServerError({
      err,
    });
  }
};

// @TODO: https://github.com/TryGhost/Ghost/issues/10735
module.exports = {
  /**
   * @description Handle permission stage for API.
   *
   * @param {Object} apiConfig - Docname & method of target ctrl.
   * @param {import('@tryghost/api-framework').Frame} frame
   * @return {Promise}
   */
  handle(apiConfig, frame) {
    debug('handle');

    // @TODO: https://github.com/TryGhost/Ghost/issues/10099
    frame.options.context = permissions.parseContext(frame.options.context);

    // CASE: Public API access (Content API and Members API)
    if (frame.options.context.public) {
      debug('public api permissions pass-through');
      return Promise.resolve(frame.options);
    }

    return nonePublicAuth(apiConfig, frame);
  },

  /**
   * @description Refuses an app on a method whose permission check is its own or none, unless
   * the method is on the allowlist. The scopes an app was approved for only cap the standard
   * check, so without this an app would act on such a method as the staff user it acts for.
   *
   * @param {Object} apiConfig - Docname & method of target ctrl.
   * @param {import('@tryghost/api-framework').Frame} frame
   */
  async handleUnchecked(apiConfig, frame) {
    if (frame.options.context?.principal?.kind !== 'app') {
      return;
    }
    if (APP_UNCHECKED_ALLOWLIST.has(`${apiConfig.docName}.${apiConfig.method}`)) {
      return;
    }
    throw appNotAllowed();
  },

  /**
   * @description Refuses an app, ahead of the route's other middleware, on a method whose
   * permission stage would refuse it whatever the request: one it may not call unchecked, or one
   * whose standard check needs a scope the app wasn't approved for. Rate limits and uploads on
   * the route then never act for a request that can't succeed. Its code is the one the stage
   * would give; its message may not be, as the stage words some refusals itself. The role and
   * row checks still run in the stage. A controller outside the pipeline has no permission stage
   * and no name the allowlist could hold, so it refuses apps.
   *
   * @param {import('@tryghost/api-framework').RoutedMethod} routed
   * @param {Object} principal - The request's principal
   */
  async refuseAppEarly(routed, principal) {
    if (principal?.kind !== 'app') {
      return;
    }
    if (!routed.docName || !routed.method) {
      throw appNotAllowed();
    }
    const { permissions: own, docName, method } = routed;
    // A method with no permissions of its own is written as a single function, which checks none
    if (own === undefined || own === false || typeof own === 'function') {
      return module.exports.handleUnchecked(
        { docName, method },
        { options: { context: { principal } } },
      );
    }
    const config = Object.assign({ docName, method }, typeof own === 'object' ? own : {});
    // A route with a finer scope needs two scopes. The refusal names the one the app lacks.
    const refusal = scopeRefusal(principal, permissionKey(config), config.finerScope);
    if (refusal) {
      throw refusal;
    }
  },

  APP_UNCHECKED_ALLOWLIST,
  actionOf,
  permissionKey,
};
