const ghostBookshelf = require('./base');

const EmailRecipientFailure = ghostBookshelf.Model.extend(
  {
    tableName: 'email_recipient_failures',
    hasTimestamps: false,

    defaults() {
      return {};
    },

    email() {
      return this.belongsTo('Email', 'email_id');
    },

    member() {
      return this.belongsTo('Member', 'member_id');
    },

    emailRecipient() {
      return this.belongsTo('EmailRecipient', 'email_recipient_id');
    },

    customQuery(qb, options) {
      if (options.emailId !== undefined) {
        qb.where('email_recipient_failures.email_id', options.emailId);
      }
    },
  },
  {
    permittedOptions(methodName) {
      const options = ghostBookshelf.Model.permittedOptions.call(this, methodName);
      if (methodName === 'findPage') {
        options.push('emailId');
      }
      return options;
    },
  },
);

module.exports = {
  EmailRecipientFailure: ghostBookshelf.model('EmailRecipientFailure', EmailRecipientFailure),
};
