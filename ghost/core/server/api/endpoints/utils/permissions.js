const debug = require('@tryghost/debug')('api:endpoints:utils:permissions');
const _ = require('lodash');
const permissions = require('../../../auth/permissions');
const tpl = require('@tryghost/tpl');
const errors = require('@tryghost/errors');
const { standardPermissionCheckOf } = require('@tryghost/api-framework');
const { capabilityKey } = require('../../../auth/policy/capabilities');

const messages = {
  noPermissionToCall: 'You do not have permission to {method} {docName}',
};

/** The object type a docName names in permissions, e.g. `posts` → `post` */
const singularOf = (docName) =>
  docName.match(/ies$/) ? docName.replace(/ies$/, 'y') : docName.replace(/s$/, '');

/** The action a method checks: its name in snake_case, e.g. `exportContent` → `export_content` */
const actionOf = (method) => _.snakeCase(method);

/**
 * What the standard check asks of a caller, from what the pipeline hands it: the method's
 * docName and name, or the ones its `permissions` gives in their place, and its finer scope.
 *
 * @param {{docName: string, method: string, finerScope?: string}} apiConfig
 */
const standardCheck = (apiConfig) => {
  const objectType = singularOf(apiConfig.docName);
  const action = actionOf(apiConfig.method);
  return {
    objectType,
    action,
    /** The permission key, such as `post:browse` */
    permission: capabilityKey(objectType, action),
    finerScope: apiConfig.finerScope,
  };
};

/**
 * The permission the standard check asks for when the pipeline runs `controllerMethod`, with the
 * finer scope when there is one. Undefined for a method that checks its own permissions or none,
 * and for a controller outside the pipeline.
 *
 * @param {unknown} controllerMethod
 * @return {{permission: string, finerScope?: string} | undefined}
 */
const standardCheckOf = (controllerMethod) => {
  const apiConfig = standardPermissionCheckOf(controllerMethod);
  if (!apiConfig) {
    return undefined;
  }
  const { permission, finerScope } = standardCheck(apiConfig);
  return finerScope ? { permission, finerScope } : { permission };
};

/**
 * @description Handle requests, which need authentication.
 *
 * @param {Object} apiConfig - Docname & method of API ctrl
 * @param {import('@tryghost/api-framework').Frame} frame
 * @return {Promise}
 */
const nonePublicAuth = async (apiConfig, frame) => {
  debug('check admin permissions');

  const { objectType, action, finerScope } = standardCheck(apiConfig);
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
    const permissionCheck = permissions.canThis(frame.options.context)[action][objectType];
    // Scoped principals also need the route's finer scope, if it has one
    const result = await permissionCheck(permissionIdentifier, unsafeAttrObject, finerScope);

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

  actionOf,
  standardCheckOf,
};
