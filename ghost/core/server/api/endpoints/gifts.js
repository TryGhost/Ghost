const domainEvents = require('@tryghost/domain-events');
const StartGiftReminderFlushEvent = require('../../services/gifts/events/start-gift-reminder-flush-event');
const {
  StartGiftDeliveryFlushEvent,
} = require('../../services/gifts/events/start-gift-delivery-flush-event');

/** @type {import('@tryghost/api-framework').Controller} */
const controller = {
  docName: 'gifts',

  flushReminders: {
    statusCode: 204,
    headers: {
      cacheInvalidate: false,
    },
    permissions: {
      docName: 'gifts',
      method: 'flush_reminders',
    },
    query() {
      domainEvents.dispatch(StartGiftReminderFlushEvent.create());
    },
  },

  flushDeliveries: {
    statusCode: 204,
    headers: {
      cacheInvalidate: false,
    },
    permissions: {
      docName: 'gifts',
      method: 'flush_deliveries',
    },
    query() {
      domainEvents.dispatch(StartGiftDeliveryFlushEvent.create());
    },
  },
};

module.exports = controller;
