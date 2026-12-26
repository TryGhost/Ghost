const errors = require('@tryghost/errors');
const ghostBookshelf = require('./base');
const { joinsFor } = require('../lib/filters');
const { relations: schemaRelations } = require('../data/schema/relations');

const EmailSpamComplaintEvent = ghostBookshelf.Model.extend(
  {
    tableName: 'email_spam_complaint_events',

    filterRelations: function filterRelations() {
      return joinsFor(schemaRelations.email_spam_complaint_events, ['email']);
    },

    email() {
      return this.belongsTo('Email', 'email_id');
    },

    member() {
      return this.belongsTo('Member', 'member_id');
    },
  },
  {
    async edit() {
      throw new errors.IncorrectUsageError({
        message: 'Cannot edit EmailSpamComplaintEvent',
      });
    },

    async destroy() {
      throw new errors.IncorrectUsageError({
        message: 'Cannot destroy EmailSpamComplaintEvent',
      });
    },
  },
);

module.exports = {
  EmailSpamComplaintEvent: ghostBookshelf.model('EmailSpamComplaintEvent', EmailSpamComplaintEvent),
};
