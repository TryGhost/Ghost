// Composition root for the webhook dispatch pipeline: builds the
// serialize → payload → trigger chain and registers the model-event
// listeners. Requires are deferred until listen() runs so the model layer
// isn't loaded before boot wires it.
module.exports = {
  listen() {
    const models = require('../../models');
    const limitService = require('../../../legacy-registry/limits').getLimitService();
    const events = require('../../lib/common/events');
    const urlService = require('../url');
    const membersService = require('../members');
    const createSerialize = require('./serialize');
    const createPayload = require('./payload');
    const WebhookTrigger = require('./webhook-trigger');
    const registerListeners = require('./listen');
    const { holdsAsInternal } = require('../../auth/policy/capabilities');

    // Looked up when an event arrives: the members service starts alongside this one.
    const readMemberMetafields = (memberId) =>
      membersService.api.memberBREADService.readMetafieldsForMember(memberId, holdsAsInternal);

    const serialize = createSerialize({ urlService, readMemberMetafields });
    const payload = createPayload({ serialize });
    const trigger = new WebhookTrigger({ models, payload, limitService });

    registerListeners({ events, trigger });
  },
};
