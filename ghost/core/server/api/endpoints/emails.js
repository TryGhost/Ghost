const models = require('../../models');
const tpl = require('@tryghost/tpl');
const errors = require('@tryghost/errors');
const emailService = require('../../services/email-service');
const emailAnalytics = require('../../services/email-analytics');
const { builder: f, narrow, refine } = require('../../lib/filters');
const { restrictAdminApiQueryOptions } = require('./utils/api-filter-utils');

const messages = {
  emailNotFound: 'Email not found.',
  retryNotAllowed: 'Only failed emails can be retried',
};

const allowedBatchIncludes = ['count.recipients'];
const allowedFailureIncludes = ['member', 'email_recipient'];

/** @type {import('@tryghost/api-framework').Controller} */
const controller = {
  docName: 'emails',

  browse: {
    headers: {
      cacheInvalidate: false,
    },
    options: ['limit', 'fields', 'filter', 'order', 'page'],
    permissions: true,
    async query(frame) {
      return await models.Email.findPage(restrictAdminApiQueryOptions(frame.options));
    },
  },

  read: {
    headers: {
      cacheInvalidate: false,
    },
    options: ['fields'],
    validation: {
      options: {
        fields: ['html', 'plaintext', 'subject'],
      },
    },
    data: ['id'],
    permissions: true,
    async query(frame) {
      const model = await models.Email.findOne(frame.data, frame.options);
      if (!model) {
        throw new errors.NotFoundError({
          message: tpl(messages.emailNotFound),
        });
      }

      return model;
    },
  },

  sendingStatus: {
    headers: {
      cacheInvalidate: false,
    },
    data: ['id'],
    permissions: {
      method: 'read',
    },
    async query(frame) {
      return await emailService.controller.getSendingStatus(frame);
    },
  },

  retry: {
    headers: {
      cacheInvalidate: false,
    },
    data: ['id'],
    permissions: true,
    async query(frame) {
      return await emailService.controller.retryFailedEmail(frame);
    },
  },

  browseBatches: {
    headers: {
      cacheInvalidate: false,
    },
    options: ['limit', 'fields', 'filter', 'order', 'page', 'include'],
    data: ['id'],
    validation: {
      options: {
        include: {
          values: allowedBatchIncludes,
        },
      },
    },
    permissions: {
      method: 'browse',
    },
    async query(frame) {
      const filter = refine(frame.options.filter, narrow(f.eq('email_id', frame.data.id)));
      return await models.EmailBatch.findPage(
        restrictAdminApiQueryOptions({ ...frame.options, filter }),
      );
    },
  },

  browseFailures: {
    headers: {
      cacheInvalidate: false,
    },
    options: ['limit', 'fields', 'filter', 'order', 'page', 'include'],
    data: ['id'],
    validation: {
      options: {
        include: {
          values: allowedFailureIncludes,
        },
      },
    },
    permissions: {
      method: 'browse',
    },
    async query(frame) {
      const filter = refine(frame.options.filter, narrow(f.eq('email_id', frame.data.id)));
      return await models.EmailRecipientFailure.findPage(
        restrictAdminApiQueryOptions({ ...frame.options, filter }),
      );
    },
  },

  analyticsStatus: {
    headers: {
      cacheInvalidate: false,
    },
    permissions: {
      method: 'browse',
    },
    async query() {
      return emailAnalytics.getNewsletters().service.getStatus();
    },
  },

  scheduleAnalytics: {
    headers: {
      cacheInvalidate: false,
    },
    permissions: {
      method: 'browse',
    },
    data: ['id'],
    options: ['begin', 'end'],
    async query(frame) {
      const { begin: beginParam, end: endParam, ...findOptions } = frame.options;
      const model = await models.Email.findOne(frame.data, findOptions);

      const begin = beginParam ? new Date(beginParam) : model.get('created_at');
      const end = endParam
        ? new Date(endParam)
        : new Date(
            Math.min(
              Date.now() - 60 * 60 * 1000,
              model.get('created_at').getTime() + 24 * 60 * 60 * 1000 * 7,
            ),
          );

      return emailAnalytics.getNewsletters().service.schedule({ begin, end });
    },
  },

  cancelScheduledAnalytics: {
    headers: {
      cacheInvalidate: false,
    },
    permissions: {
      method: 'browse',
    },
    async query() {
      return emailAnalytics.getNewsletters().service.cancelScheduled();
    },
  },
};

module.exports = controller;
