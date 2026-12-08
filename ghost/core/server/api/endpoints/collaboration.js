const errors = require('@tryghost/errors');
const tpl = require('@tryghost/tpl');
const labs = require('../../../shared/labs');
const permissionsService = require('../../auth/permissions');
const collaboration = require('../../services/collaboration').default;

const messages = {
  notFound: 'Resource not found',
  staffOnly: 'Editing together requires a staff user',
  postRequired: 'A post id is required',
};

/**
 * The endpoint exists only while collaboration is switched on, so a site without it
 * answers 404 and clients stop asking. Integration keys carry no user and can't
 * take part. Everything else is the question every post write asks: may this user
 * edit this post.
 */
async function requireEditorOfPost(frame) {
  if (!labs.isSet('editorCollaboration') || !labs.isSet('editorCardFields')) {
    throw new errors.NotFoundError({ message: tpl(messages.notFound) });
  }
  if (!frame.options.context.user) {
    throw new errors.NoPermissionError({ message: tpl(messages.staffOnly) });
  }
  const postId = frame.data.collaboration?.[0]?.post_id;
  if (typeof postId !== 'string' || !postId) {
    throw new errors.ValidationError({ message: tpl(messages.postRequired) });
  }
  await permissionsService.canThis(frame.options.context).edit.post(postId);
}

/** @type {import('@tryghost/api-framework').Controller} */
const controller = {
  docName: 'collaboration',

  // Hands a signed-in user a ticket to join the shared document of a post they may
  // edit. The WebSocket endpoint accepts the ticket once.
  createTicket: {
    headers: { cacheInvalidate: false },
    statusCode: 201,
    permissions: requireEditorOfPost,
    async query(frame) {
      const { post_id: postId, format } = frame.data.collaboration[0];
      return collaboration.service.issueTicket({
        userId: frame.options.context.user,
        postId,
        format,
      });
    },
  },
};

module.exports = controller;
