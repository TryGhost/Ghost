const models = require('../../models');
const configService = require('../../../shared/config');
const settingsCache = require('../../../shared/settings-cache');

function createSuppressionList() {
  // Follows the provider chosen in email-service/bulk-email-provider.js
  if (configService.get('bulkEmail:provider') === 'resend') {
    const { ResendEmailSuppressionList } = require('./resend-email-suppression-list');
    return new ResendEmailSuppressionList({
      Suppression: models.Suppression,
    });
  }

  const MailgunClient = require('../../lib/mailgun/mailgun-client');
  const MailgunEmailSuppressionList = require('./mailgun-email-suppression-list');
  const mailgunClient = new MailgunClient({
    config: configService,
    settings: settingsCache,
  });
  return new MailgunEmailSuppressionList({
    Suppression: models.Suppression,
    apiClient: mailgunClient,
  });
}

module.exports = createSuppressionList();
