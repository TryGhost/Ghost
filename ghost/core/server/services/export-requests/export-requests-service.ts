import type { GhostLogger } from '@tryghost/logging';
import type { ConfigInstance } from '../../../shared/config/loader';
import {
  buildSignedWebhookRequest,
  describeWebhookError,
  sanitizeWebhookUrl,
} from '../../lib/signed-webhook';
import type { ASYNC_EXPORT_COMPONENTS } from '../../data/exporter/export-components';

type AsyncExportComponents = Record<(typeof ASYNC_EXPORT_COMPONENTS)[number], boolean>;
const errors = require('@tryghost/errors');

type ExportRequestBody = {
  type: 'export';
  siteId: string;
  components: AsyncExportComponents;
  requestedByUserId: string;
};

type ExportRequestsServiceDependencies = {
  config: Pick<ConfigInstance, 'get'>;
  logging: Pick<GhostLogger, 'info' | 'warn' | 'error'>;
  request: (url: string, options: unknown) => Promise<unknown>;
};

export class ExportRequestsService {
  #config: ExportRequestsServiceDependencies['config'];
  #logging: ExportRequestsServiceDependencies['logging'];
  #request: ExportRequestsServiceDependencies['request'];

  constructor(dependencies: ExportRequestsServiceDependencies) {
    this.#config = dependencies.config;
    this.#logging = dependencies.logging;
    this.#request = dependencies.request;
  }

  #readExportRequestConfig() {
    return {
      webhookUrl: this.#config.get('hostSettings:export:webhookUrl'),
      webhookSecret: this.#config.get('hostSettings:export:webhookSecret'),
      siteId: this.#config.get('hostSettings:siteId'),
    };
  }

  /**
   * Requests an async export from the configured host service.
   * The host service generates the export in the background and emails a
   * download link to the staff user who requested it.
   *
   * The requester is sent as their user id rather than an email address.
   * The host reads the address from this site's database when the export is
   * ready.
   *
   * The webhook is a shared channel that dispatches on the `type` field of
   * the event envelope, and the receiver is fire-and-forget (it always
   * responds 200) — a 2xx means "delivered", not "validated".
   */
  async requestExport({
    components,
    requestedByUserId,
  }: {
    components: AsyncExportComponents;
    requestedByUserId: string;
  }): Promise<void> {
    const { webhookUrl, webhookSecret, siteId } = this.#readExportRequestConfig();

    if (typeof webhookUrl !== 'string' || webhookUrl.length === 0) {
      throw new errors.NotFoundError({
        message: 'Export generation is not enabled on this site',
      });
    }

    if (typeof webhookSecret !== 'string' || webhookSecret.length === 0) {
      this.#logging.error(
        'Export request is misconfigured: hostSettings:export:webhookSecret is missing while hostSettings:export:webhookUrl is set.',
      );
      throw new errors.IncorrectUsageError({
        message: 'Export requests are not configured correctly on this site',
      });
    }

    const normalizedSiteId =
      typeof siteId === 'string' ? siteId : typeof siteId === 'number' ? String(siteId) : '';

    if (normalizedSiteId.length === 0) {
      this.#logging.error(
        'Export request is misconfigured: hostSettings:siteId is missing while hostSettings:export:webhookUrl is set.',
      );
      throw new errors.IncorrectUsageError({
        message: 'Export requests are not configured correctly on this site',
      });
    }

    const payload: ExportRequestBody = {
      type: 'export',
      siteId: normalizedSiteId,
      components,
      requestedByUserId,
    };

    // Sent once, as each delivery can schedule an export: got never retries a
    // POST, only the GET that may follow a 303.
    const requestOptions = buildSignedWebhookRequest({
      payload,
      secret: webhookSecret,
    });

    const sanitizedUrl = sanitizeWebhookUrl(webhookUrl);
    this.#logging.info(`Requesting export generation from "${sanitizedUrl}"`);

    try {
      await this.#request(webhookUrl, requestOptions);
    } catch (error) {
      const message = describeWebhookError(error);
      this.#logging.error(`Failed to request export generation from "${sanitizedUrl}": ${message}`);
      throw new errors.InternalServerError({
        statusCode: 502,
        message: 'Failed to start the export. Please try again later.',
      });
    }
  }
}
