import type { GhostLogger } from '@tryghost/logging';
import {
  buildSignedWebhookRequest,
  describeWebhookError,
  sanitizeWebhookUrl,
} from '../../lib/signed-webhook';

type Config = {
  get(key: string): unknown;
};

type UrlUtils = {
  getSiteUrl(): string;
};

type RequestFn = (url: string, options: unknown) => Promise<unknown>;

type SettingsModel = {
  get(field: string): unknown;
};

type ModelEventListener = (model: SettingsModel) => void;

type ModelEvents = {
  removeListener(event: string, listener: ModelEventListener): ModelEvents;
  on(event: string, listener: ModelEventListener): ModelEvents;
};

const SETTINGS_TITLE_EDITED = 'settings.title.edited' as const;

type SettingsTitleEditedBody = {
  type: typeof SETTINGS_TITLE_EDITED;
  siteId: string;
  siteUrl: string;
  title: string;
};

export type ContentCheckServiceDeps = {
  config: Config;
  logging: Pick<GhostLogger, 'info' | 'warn' | 'error'>;
  request: RequestFn;
  urlUtils: UrlUtils;
  events: ModelEvents;
};

export class ContentCheckService {
  #config: Config;
  #logging: Pick<GhostLogger, 'info' | 'warn' | 'error'>;
  #request: RequestFn;
  #urlUtils: UrlUtils;
  #events: ModelEvents;
  #listener: ModelEventListener;

  constructor({ config, logging, request, urlUtils, events }: ContentCheckServiceDeps) {
    this.#config = config;
    this.#logging = logging;
    this.#request = request;
    this.#urlUtils = urlUtils;
    this.#events = events;
    this.#listener = this.handleTitleEdited.bind(this);
  }

  handleTitleEdited(model: SettingsModel): void {
    this.sendTitleChanged(model).catch(() => {
      // Errors are already logged inside sendTitleChanged.
    });
  }

  async sendTitleChanged(model: SettingsModel): Promise<void> {
    try {
      const { webhookUrl, webhookSecret, siteId } = this.#readContentCheckConfig();

      if (!webhookUrl) {
        return;
      }

      if (!webhookSecret) {
        this.#logging.warn(
          'Content check webhook is misconfigured: hostSettings:contentCheck:webhookUrl is set but webhookSecret is missing.',
        );
        return;
      }

      const titleRaw = model.get('value');
      const title = typeof titleRaw === 'string' ? titleRaw.trim() : '';
      if (title.length === 0) {
        return;
      }

      const payload: SettingsTitleEditedBody = {
        type: SETTINGS_TITLE_EDITED,
        siteId,
        siteUrl: this.#urlUtils.getSiteUrl(),
        title,
      };

      const requestOptions = buildSignedWebhookRequest({
        payload,
        secret: webhookSecret,
      });

      const sanitizedUrl = sanitizeWebhookUrl(webhookUrl);
      this.#logging.info(`Triggering content check webhook to "${sanitizedUrl}"`);

      try {
        await this.#request(webhookUrl, requestOptions);
      } catch (error) {
        const message = describeWebhookError(error);
        this.#logging.error(
          `Failed to send content check webhook to "${sanitizedUrl}": ${message}`,
        );
      }
    } catch (error) {
      this.#logging.error({ err: error }, 'Failed to prepare content check webhook');
    }
  }

  subscribeEvents(): void {
    this.#events
      .removeListener(SETTINGS_TITLE_EDITED, this.#listener)
      .on(SETTINGS_TITLE_EDITED, this.#listener);
  }

  unsubscribeEvents(): void {
    this.#events.removeListener(SETTINGS_TITLE_EDITED, this.#listener);
  }

  #readContentCheckConfig(): {
    webhookUrl: string | null;
    webhookSecret: string | null;
    siteId: string;
  } {
    const webhookUrl = this.#config.get('hostSettings:contentCheck:webhookUrl');
    const webhookSecret = this.#config.get('hostSettings:contentCheck:webhookSecret');
    const siteId = this.#config.get('hostSettings:siteId');

    return {
      webhookUrl: typeof webhookUrl === 'string' && webhookUrl.length > 0 ? webhookUrl : null,
      webhookSecret:
        typeof webhookSecret === 'string' && webhookSecret.length > 0 ? webhookSecret : null,
      siteId:
        typeof siteId === 'string' && siteId.length > 0
          ? siteId
          : typeof siteId === 'number' && Number.isFinite(siteId)
            ? String(siteId)
            : '',
    };
  }
}
