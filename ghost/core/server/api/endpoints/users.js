const tpl = require('@tryghost/tpl');
const errors = require('@tryghost/errors');
const models = require('../../models');
const permissionsService = require('../../auth/permissions');
const auth = require('../../auth');
const { restrictAdminApiQueryOptions } = require('./utils/api-filter-utils');
const usersService = require('../../services/users').default;
const labs = require('../../../shared/labs');

const ALLOWED_INCLUDES = ['count.posts', 'permissions', 'roles', 'roles.permissions', 'two_factor'];
const UNSAFE_ATTRS = ['status', 'roles'];

// Chosen once at load, as in auth/authenticate.ts
const isBetterAuth = auth.isBetterAuth;

const messages = {
  noPermissionToAction: 'You do not have permission to perform this action',
  userNotFound: 'User not found.',
};

const roleName = (user) => user.related('roles').first()?.get('name');

// The Owner resets anyone's app, an Administrator anyone's but the Owner's; nobody their own,
// which needs a code from it
async function permissionToResetTwoFactor(frame) {
  const noPermission = new errors.NoPermissionError({
    message: tpl(messages.noPermissionToAction),
  });
  // Staff only: an integration has no role to check
  if (!frame.user || getTargetId(frame) === frame.user.id) {
    throw noPermission;
  }
  const targetId = getTargetId(frame);
  const [actor, target] = await Promise.all([
    models.User.findOne({ id: frame.user.id }, { withRelated: ['roles'] }),
    models.User.findOne({ id: targetId, status: 'all' }, { withRelated: ['roles'] }),
  ]);
  if (!target) {
    throw new errors.NotFoundError({ message: tpl(messages.userNotFound) });
  }
  const actorRole = actor && roleName(actor);
  if (actorRole !== 'Owner' && (actorRole !== 'Administrator' || roleName(target) === 'Owner')) {
    throw noPermission;
  }
}

function permissionOnlySelf(frame) {
  const targetId = getTargetId(frame);
  const userId = frame.user.id;
  if (targetId !== userId) {
    return Promise.reject(
      new errors.NoPermissionError({ message: tpl(messages.noPermissionToAction) }),
    );
  }
  return Promise.resolve();
}

function getTargetId(frame) {
  return frame.options.id === 'me' ? frame.user.id : frame.options.id;
}

// When a user changes their own password we destroy all of their sessions in
// the model, then rotate the session_id here and mint a fresh verified session
// for the current browser. Rotating invalidates any cloned or stolen copy of
// the pre-change cookie.
async function rotateSessionForSelfPasswordChange(frame, user) {
  const targetUserId = frame.data.password[0].user_id;
  const currentUserId = frame.options.context && frame.options.context.user;
  if (targetUserId !== currentUserId) {
    return;
  }
  const req = frame.original.session && frame.original.session.req;
  if (!req) {
    return;
  }
  await auth.session.sessionService.rotateAndAssignVerifiedUserToSession({
    req,
    user,
    ip: frame.options.ip,
  });
}

// Under better-auth: revokes the user's sessions, then gives the current
// browser a new verified one on a self password change (plan §5.1)
async function replaceSessionsForPasswordChange(frame) {
  const targetUserId = frame.data.password[0].user_id;
  await auth.staffSessions.revokeUserSessions(targetUserId);
  if (targetUserId === frame.options.context?.user) {
    frame.setHeader(
      'Set-Cookie',
      await auth.staffSessions.createVerifiedSession(targetUserId, {
        ipAddress: frame.options.ip,
        userAgent: frame.options.userAgent,
      }),
    );
  }
}

// Under better-auth: suspending or locking a user signs them out everywhere (plan §5.4)
async function revokeSessionsOnSuspension({ status }, userId) {
  if (isBetterAuth && models.User.inactiveStates.includes(status)) {
    await auth.staffSessions.revokeUserSessions(userId);
  }
}

// Only where apps are on: the plugin is registered and the flag is set
async function resetTwoFactor(frame) {
  const api = isBetterAuth && auth.betterAuth.service.api;
  if (!api?.resetTwoFactor || !labs.isSet('staffAuthenticatorApp')) {
    throw new errors.NotFoundError({ message: tpl(messages.userNotFound) });
  }
  const targetId = getTargetId(frame);
  await api.resetTwoFactor({
    body: {
      userId: targetId,
      actorName: frame.user.get('name'),
      userAgent: frame.options.userAgent,
      ipAddress: frame.options.ip,
    },
  });
  await auth.staffSessions.revokeUserSessions(targetId);
}

/**
 * For `include=two_factor`: which of these users have an authenticator app.
 * Only the Owner and Administrators see it, and only while apps are on.
 */
async function readTwoFactorStatus(frame, userIds) {
  if (!frame.twoFactorInclude || !isBetterAuth || !labs.isSet('staffAuthenticatorApp')) {
    return;
  }
  const { shouldCreateInDevelopmentTables } = require('../../data/schema/in-development');
  const viewerId = frame.options.context?.user;
  if (!shouldCreateInDevelopmentTables() || !viewerId) {
    return;
  }
  const viewer = await models.User.findOne({ id: viewerId }, { withRelated: ['roles'] });
  if (!viewer || !['Owner', 'Administrator'].includes(roleName(viewer))) {
    return;
  }
  const { knex } = require('../../data/db');
  const enrolled = await knex('user_two_factors')
    .whereIn('user_id', userIds)
    .where('verified', true)
    .pluck('user_id');
  frame.twoFactorUsers = new Set(enrolled);
}

async function fetchOrCreateStaffToken(userId) {
  const token = await models.ApiKey.findOne({ user_id: userId }, {});

  if (!token) {
    const newToken = await models.ApiKey.add({ user_id: userId, type: 'admin' });
    return newToken;
  }

  return token;
}

function shouldInvalidateCacheAfterChange(model) {
  // Model attributes that should trigger cache invalidation when changed
  // (because they affect the frontend)
  const publicAttrs = [
    'name',
    'slug',
    'profile_image',
    'cover_image',
    'bio',
    'website',
    'location',
    'facebook',
    'twitter',
    'mastodon',
    'youtube',
    'linkedin',
    'bluesky',
    'instagram',
    'tiktok',
    'threads',
    'status',
    'visibility',
    'meta_title',
    'meta_description',
  ];

  if (model.wasChanged() === false) {
    return false;
  }

  // Check if any of the changed attributes are public
  for (const attr of Object.keys(model._changed)) {
    if (publicAttrs.includes(attr) === true) {
      return true;
    }
  }

  return false;
}

/** @type {import('@tryghost/api-framework').Controller} */
const controller = {
  docName: 'users',

  browse: {
    headers: {
      cacheInvalidate: false,
    },
    options: ['include', 'filter', 'fields', 'limit', 'order', 'page', 'debug'],
    validation: {
      options: {
        include: {
          values: ALLOWED_INCLUDES,
        },
      },
    },
    permissions: true,
    async query(frame) {
      const page = await models.User.findPage(restrictAdminApiQueryOptions(frame.options));
      await readTwoFactorStatus(
        frame,
        page.data.map((user) => user.id),
      );
      return page;
    },
  },

  read: {
    headers: {
      cacheInvalidate: false,
    },
    options: ['include', 'fields', 'debug'],
    data: ['id', 'slug', 'email', 'role'],
    validation: {
      options: {
        include: {
          values: ALLOWED_INCLUDES,
        },
      },
    },
    permissions: true,
    async query(frame) {
      const model = await models.User.findOne(frame.data, frame.options);
      if (!model) {
        throw new errors.NotFoundError({
          message: tpl(messages.userNotFound),
        });
      }

      await readTwoFactorStatus(frame, [model.id]);
      return model;
    },
  },

  edit: {
    headers: {
      cacheInvalidate: false,
    },
    options: ['id', 'include'],
    validation: {
      options: {
        include: {
          values: ALLOWED_INCLUDES,
        },
        id: {
          required: true,
        },
      },
    },
    permissions: {
      unsafeAttrs: UNSAFE_ATTRS,
    },
    async query(frame) {
      const model = await models.User.edit(frame.data.users[0], frame.options);
      if (!model) {
        throw new errors.NotFoundError({
          message: tpl(messages.userNotFound),
        });
      }

      await revokeSessionsOnSuspension(frame.data.users[0], model.id);
      await readTwoFactorStatus(frame, [model.id]);

      if (shouldInvalidateCacheAfterChange(model)) {
        frame.setHeader('X-Cache-Invalidate', '/*');
      }

      return model;
    },
  },

  destroy: {
    statusCode: 204,
    headers: {
      cacheInvalidate: true,
    },
    options: ['id'],
    validation: {
      options: {
        id: {
          required: true,
        },
      },
    },
    permissions: true,
    async query(frame) {
      let destroyed;
      try {
        destroyed = usersService.service.destroyUser(frame.options);
      } catch (err) {
        throw new errors.NoPermissionError({
          err: err,
        });
      }
      await destroyed;
      // After the commit: the user's rows are locked until then
      if (isBetterAuth) {
        await auth.staffSessions.revokeUserSessions(frame.options.id);
      }
    },
  },

  changePassword: {
    headers: {
      cacheInvalidate: false,
    },
    options: ['ip', 'userAgent'],
    validation: {
      docName: 'password',
      data: {
        newPassword: { required: true },
        ne2Password: { required: true },
        user_id: { required: true },
      },
    },
    permissions: {
      docName: 'user',
      method: 'edit',
      identifier(frame) {
        return frame.data.password[0].user_id;
      },
    },
    async query(frame) {
      const result = await models.User.changePassword(frame.data.password[0], frame.options);
      if (isBetterAuth) {
        await replaceSessionsForPasswordChange(frame);
      } else {
        await rotateSessionForSelfPasswordChange(frame, result);
      }
      return result;
    },
  },

  transferOwnership: {
    headers: {
      cacheInvalidate: false,
    },
    async permissions(frame) {
      const ownerRole = await models.Role.findOne({ name: 'Owner' });
      return permissionsService.canThis(frame.options.context).assign.role(ownerRole);
    },
    query(frame) {
      return models.User.transferOwnership(frame.data.owner[0], frame.options);
    },
  },

  /**
   * Turns off another staff user's authenticator app, when they've lost it,
   * and signs them out everywhere. They're emailed. Only where apps are on.
   */
  resetTwoFactor: {
    statusCode: 204,
    headers: {
      cacheInvalidate: false,
    },
    options: ['id', 'ip', 'userAgent'],
    validation: {
      options: {
        id: {
          required: true,
        },
      },
    },
    permissions: permissionToResetTwoFactor,
    query: resetTwoFactor,
  },

  readStaffToken: {
    headers: {
      cacheInvalidate: false,
    },
    options: ['id'],
    validation: {
      options: {
        id: {
          required: true,
        },
      },
    },
    permissions: permissionOnlySelf,
    query(frame) {
      const targetId = getTargetId(frame);
      return fetchOrCreateStaffToken(targetId);
    },
  },

  regenerateStaffToken: {
    headers: {
      cacheInvalidate: false,
    },
    options: ['id'],
    validation: {
      options: {
        id: {
          required: true,
        },
      },
    },
    permissions: permissionOnlySelf,
    async query(frame) {
      const targetId = getTargetId(frame);
      const model = await fetchOrCreateStaffToken(targetId);
      return models.ApiKey.refreshSecret(model.toJSON(), Object.assign({}, { id: model.id }));
    },
  },
};

module.exports = controller;
