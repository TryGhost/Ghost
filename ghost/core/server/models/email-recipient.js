const ghostBookshelf = require('./base');
const { joinsFor } = require('../lib/filters');
const { relations: schemaRelations } = require('../data/schema/relations');

const EmailRecipient = ghostBookshelf.Model.extend({
  tableName: 'email_recipients',
  hasTimestamps: false,

  filterRelations: function filterRelations() {
    return joinsFor(schemaRelations.email_recipients, ['email']);
  },

  email() {
    return this.belongsTo('Email', 'email_id');
  },
  emailBatch() {
    return this.belongsTo('EmailBatch', 'batch_id');
  },
  member() {
    return this.belongsTo('Member', 'member_id');
  },
});

const EmailRecipients = ghostBookshelf.Collection.extend({
  model: EmailRecipient,
});

module.exports = {
  EmailRecipient: ghostBookshelf.model('EmailRecipient', EmailRecipient),
  EmailRecipients: ghostBookshelf.collection('EmailRecipients', EmailRecipients),
};
