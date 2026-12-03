import type { GhostLogger } from '@tryghost/logging';
import {
  buildSignedWebhookRequest,
  describeWebhookError,
  sanitizeWebhookUrl,
} from '../../lib/signed-webhook';

type Config = {
  get(key: string): unknown;
};

type SettingsCache = {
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
  siteUuid: string;
  siteUrl: string;
  title: string;
};

export type HostEventsServiceDeps = {
  config: Config;
  settingsCache: SettingsCache;
  logging: Pick<GhostLogger, 'info' | 'warn' | 'error'>;
  request: RequestFn;
  urlUtils: UrlUtils;
  events: ModelEvents;
};

export class HostEventsService {
  #config: Config;
  #settingsCache: SettingsCache;
  #logging: Pick<GhostLogger, 'info' | 'warn' | 'error'>;
  #request: RequestFn;
  #urlUtils: UrlUtils;
  #events: ModelEvents;
  #listener: ModelEventListener;

  constructor({
    config,
    settingsCache,
    logging,
    request,
    urlUtils,
    events,
  }: HostEventsServiceDeps) {
    this.#config = config;
    this.#settingsCache = settingsCache;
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
      const { webhookUrl, webhookSecret, siteUuid } = this.#readHostEventsConfig();

      if (!webhookUrl) {
        return;
      }

      if (!webhookSecret) {
        this.#logging.warn(
          'Host events webhook is misconfigured: hostSettings:hostEvents:webhookUrl is set but webhookSecret is missing.',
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
        siteUuid,
        siteUrl: this.#urlUtils.getSiteUrl(),
        title,
      };

      const requestOptions = buildSignedWebhookRequest({
        payload,
        secret: webhookSecret,
      });

      const sanitizedUrl = sanitizeWebhookUrl(webhookUrl);
      this.#logging.info(`Triggering host events webhook to "${sanitizedUrl}"`);

      try {
        await this.#request(webhookUrl, requestOptions);
      } catch (error) {
        const message = describeWebhookError(error);
        this.#logging.error(`Failed to send host events webhook to "${sanitizedUrl}": ${message}`);
      }
    } catch (error) {
      this.#logging.error({ err: error }, 'Failed to prepare host events webhook');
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

  #readHostEventsConfig(): {
    webhookUrl: string | null;
    webhookSecret: string | null;
    siteUuid: string;
  } {
    const webhookUrl = this.#config.get('hostSettings:hostEvents:webhookUrl');
    const webhookSecret = this.#config.get('hostSettings:hostEvents:webhookSecret');
    const siteUuid = this.#settingsCache.get('site_uuid');

    return {
      webhookUrl: typeof webhookUrl === 'string' && webhookUrl.length > 0 ? webhookUrl : null,
      webhookSecret:
        typeof webhookSecret === 'string' && webhookSecret.length > 0 ? webhookSecret : null,
      siteUuid: typeof siteUuid === 'string' ? siteUuid : '',
    };
  }
}
