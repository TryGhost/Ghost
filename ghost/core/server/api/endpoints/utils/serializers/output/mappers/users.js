const url = require('../utils/url');
const rolePermissions = require('../../../../../../auth/permissions/role-permissions');
const utils = require('../../../index');

// The Content API returns these user fields as null when they are empty
const NULL_WHEN_EMPTY_IN_CONTENT_API = [
  'twitter',
  'bio',
  'website',
  'facebook',
  'meta_title',
  'meta_description',
  'location',
];

const toPermissionJSON = (perm) => ({
  action_type: perm.action_type,
  object_type: perm.object_type,
  object_id: null,
});

module.exports = (model, frame) => {
  const jsonModel = model.toJSON ? model.toJSON(frame.options) : model;

  url.forUser(model.id, jsonModel, frame.options);

  // Force-loaded for the URL computation, not requested by the caller (the
  // author permalink substitutes :slug, so `?fields=url` pulls it in).
  if (frame.forcedUrlColumns && frame.forcedUrlColumns.routerType === 'authors') {
    frame.forcedUrlColumns.columns.forEach((column) => {
      delete jsonModel[column];
    });
  }

  // Permissions come from code, not relations; see the users input serializer.
  if (frame.permissionIncludes?.permissions) {
    jsonModel.permissions = [];
  }

  if (frame.permissionIncludes?.rolePermissions && jsonModel.roles) {
    jsonModel.roles = jsonModel.roles.map((role) => ({
      ...role,
      permissions: rolePermissions.forRoles([role.name]).map(toPermissionJSON),
    }));
  }

  // Only when asked for and the viewer may see it; absent means unknown, not off
  if (frame.twoFactorUsers) {
    jsonModel.two_factor_enabled = frame.twoFactorUsers.has(model.id);
  }

  if (utils.isContentAPI(frame)) {
    for (const field of NULL_WHEN_EMPTY_IN_CONTENT_API) {
      if (jsonModel[field] === '') {
        jsonModel[field] = null;
      }
    }
  }

  return jsonModel;
};
