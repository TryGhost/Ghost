const newsletters = require('../../services/newsletters').default;
const contracts = require('./utils/serializers/output/schemas/api-contracts/admin');

/** @type {import('@tryghost/api-framework').Controller} */
const controller = {
  docName: 'newsletters',

  browse: {
    headers: {
      cacheInvalidate: false,
    },
    options: ['include', 'filter', 'fields', 'limit', 'order', 'page'],
    validation: {
      options: {
        include: {
          values: contracts.newsletters.INCLUDES,
        },
      },
    },
    permissions: true,
    query(frame) {
      return newsletters.service.browse(frame.options);
    },
  },

  read: {
    headers: {
      cacheInvalidate: false,
    },
    options: [
      'include',
      'fields',
      'debug',
      // NOTE: only for internal context
      'forUpdate',
      'transacting',
    ],
    data: ['id', 'slug', 'uuid'],
    validation: {
      options: {
        include: {
          values: contracts.newsletters.INCLUDES,
        },
      },
    },
    permissions: true,
    async query(frame) {
      return newsletters.service.read(frame.data, frame.options);
    },
  },

  add: {
    statusCode: 201,
    headers: {
      cacheInvalidate: true,
    },
    options: ['include', 'opt_in_existing'],
    validation: {
      options: {
        include: {
          values: contracts.newsletters.INCLUDES,
        },
      },
    },
    permissions: true,
    async query(frame) {
      return newsletters.service.add(frame.data.newsletters[0], frame.options);
    },
  },

  edit: {
    headers: {
      cacheInvalidate: true,
    },
    options: ['id', 'include'],
    validation: {
      options: {
        id: {
          required: true,
        },
        include: {
          values: contracts.newsletters.INCLUDES,
        },
      },
    },
    permissions: true,
    async query(frame) {
      return newsletters.service.edit(frame.data.newsletters[0], frame.options);
    },
  },

  verifyPropertyUpdate: {
    headers: {
      cacheInvalidate: false,
    },
    permissions: {
      method: 'edit',
    },
    data: ['token'],
    async query(frame) {
      return newsletters.service.verifyPropertyUpdate(frame.data.token);
    },
  },
};

module.exports = controller;
