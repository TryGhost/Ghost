const feedbackService = require('../../services/audience-feedback').default;

/** @type {import('@tryghost/api-framework').Controller} */
const controller = {
  docName: 'feedback',

  browse: {
    headers: {
      cacheInvalidate: false,
    },
    data: ['id'],
    options: ['limit', 'page', 'order', 'score'],
    validation: {
      data: {
        id: {
          type: 'string',
          required: true,
        },
      },
    },
    // One post's feedback, a row per member. A scoped principal also needs post:read_feedback,
    // which no app can hold: an app reads a post's feedback as totals, in its counts.
    permissions: {
      docName: 'posts',
      method: 'read',
      finerScope: 'post:read_feedback',
      identifier: (frame) => frame.data.id,
    },
    query(frame) {
      return feedbackService.service.controller.browse(frame);
    },
  },

  add: {
    statusCode: 201,
    headers: {
      cacheInvalidate: false,
    },
    validation: {
      data: {
        post_id: {
          required: true,
        },
        score: {
          required: true,
        },
      },
    },
    permissions: false,
    query(frame) {
      return feedbackService.service.controller.add(frame);
    },
  },
};

module.exports = controller;
