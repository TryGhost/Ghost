import assert from 'node:assert/strict';
import {
  createBulkEmailProvider,
  getBulkEmailProviderName,
  isBulkEmailConfiguredInConfig,
} from '../../../../../core/server/services/email-service/bulk-email-provider';
// @ts-expect-error This module lacks type definitions.
import MailgunEmailProvider from '../../../../../core/server/services/email-service/mailgun-email-provider';
import { ResendEmailProvider } from '../../../../../core/server/services/email-service/resend-email-provider';

function createConfig(bulkEmail?: Record<string, any> | null) {
  return {
    get: (key: string) => {
      if (key === 'bulkEmail') {
        return bulkEmail;
      }
      if (key === 'bulkEmail:provider') {
        return bulkEmail?.provider;
      }
      if (key === 'bulkEmail:resend') {
        return bulkEmail?.resend;
      }
      return undefined;
    },
  };
}

describe('Bulk email provider', function () {
  it('defaults to Mailgun', function () {
    for (const provider of [undefined, null, '']) {
      assert.equal(getBulkEmailProviderName(createConfig({ provider })), 'mailgun');
    }
    assert.equal(getBulkEmailProviderName(createConfig(undefined)), 'mailgun');
    assert.ok(
      createBulkEmailProvider({ config: createConfig(undefined), mailgunClient: {} }) instanceof
        MailgunEmailProvider,
    );
  });

  it('creates the Resend provider when configured', function () {
    const config = createConfig({ provider: 'resend', resend: { apiKey: 're_test' } });
    assert.equal(getBulkEmailProviderName(config), 'resend');
    assert.ok(
      createBulkEmailProvider({ config, mailgunClient: {} }) instanceof ResendEmailProvider,
    );
  });

  it('refuses an unknown provider', function () {
    assert.throws(() => getBulkEmailProviderName(createConfig({ provider: 'postmark' })), {
      name: 'IncorrectUsageError',
    });
  });

  it('reports whether bulk email is configured in config for the chosen provider', function () {
    assert.equal(isBulkEmailConfiguredInConfig(createConfig(undefined)), false);
    assert.equal(isBulkEmailConfiguredInConfig(createConfig({ mailgun: { apiKey: 'k' } })), true);
    assert.equal(
      isBulkEmailConfiguredInConfig(
        createConfig({ provider: 'resend', resend: { apiKey: 're_test' } }),
      ),
      true,
    );
    assert.equal(
      isBulkEmailConfiguredInConfig(createConfig({ provider: 'resend', resend: {} })),
      false,
    );
    // The Mailgun block alone does not configure Resend
    assert.equal(
      isBulkEmailConfiguredInConfig(createConfig({ provider: 'resend', mailgun: { apiKey: 'k' } })),
      false,
    );
  });
});
