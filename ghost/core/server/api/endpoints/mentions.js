const mentions = require('../../services/mentions').default;

/** @type {import('@tryghost/api-framework').Controller} */
const controller = {
  docName: 'mentions',

  receive: {
    statusCode: 202, // Required for the spec because we don't have a status page
    headers: {
      cacheInvalidate: false,
    },
    options: [],
    permissions: false,
    response: {
      format: 'plain',
    },
    async query(frame) {
      await mentions.service.controller.receive(frame);
      return null;
    },
  },
};

module.exports = controller;
