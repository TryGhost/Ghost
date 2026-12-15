const tpl = require('@tryghost/tpl');
const errors = require('@tryghost/errors');
const models = require('../../models');
const integrations = require('../../services/integrations').default;
const { builder: f, narrow } = require('../../lib/filters');

const messages = {
  resourceNotFound: '{resource} not found.',
};

const visibleIntegrations = narrow(f.in('type', ['custom', 'builtin', 'core']));

/** @type {import('@tryghost/api-framework').Controller} */
const controller = {
  docName: 'integrations',
  browse: {
    headers: {
      cacheInvalidate: false,
    },
    permissions: true,
    options: ['include', 'limit'],
    filterTransforms: visibleIntegrations,
    validation: {
      options: {
        include: {
          values: ['api_keys', 'webhooks'],
        },
      },
    },
    query({ options }) {
      return models.Integration.findPage(options);
    },
  },
  read: {
    headers: {
      cacheInvalidate: false,
    },
    permissions: true,
    data: ['id'],
    options: ['include'],
    filterTransforms: visibleIntegrations,
    validation: {
      data: {
        id: {
          required: true,
        },
      },
      options: {
        include: {
          values: ['api_keys', 'webhooks'],
        },
      },
    },
    async query({ data, options }) {
      try {
        return models.Integration.findOne(data, Object.assign(options, { require: true }));
      } catch (e) {
        if (e instanceof models.Integration.NotFoundError) {
          throw new errors.NotFoundError({
            message: tpl(messages.resourceNotFound, { resource: 'Integration' }),
          });
        }
      }
    },
  },
  edit: {
    headers: {
      cacheInvalidate: false,
    },
    permissions: true,
    data: ['name', 'icon_image', 'description', 'webhooks'],
    options: ['id', 'keyid', 'include'],
    validation: {
      options: {
        id: {
          required: true,
        },
        include: {
          values: ['api_keys', 'webhooks'],
        },
      },
    },
    query({ data, options }) {
      return integrations.service.edit(data, options);
    },
  },
  add: {
    statusCode: 201,
    headers: {
      cacheInvalidate: false,
    },
    permissions: true,
    data: ['name', 'icon_image', 'description', 'webhooks'],
    options: ['include'],
    validation: {
      data: {
        name: {
          required: true,
        },
      },
      options: {
        include: {
          values: ['api_keys', 'webhooks'],
        },
      },
    },
    query({ data, options }) {
      const dataWithApiKeys = Object.assign(
        {
          api_keys: [{ type: 'content' }, { type: 'admin' }],
        },
        data,
      );
      return models.Integration.add(dataWithApiKeys, options);
    },
  },
  destroy: {
    statusCode: 204,
    headers: {
      cacheInvalidate: false,
    },
    permissions: true,
    options: ['id'],
    validation: {
      options: {
        id: {
          required: true,
        },
      },
    },
    async query({ options }) {
      try {
        return models.Integration.destroy(Object.assign(options, { require: true }));
      } catch (e) {
        if (e instanceof models.Integration.NotFoundError) {
          throw new errors.NotFoundError({
            message: tpl(messages.resourceNotFound, { resource: 'Integration' }),
          });
        }
      }
    },
  },
};

module.exports = controller;
