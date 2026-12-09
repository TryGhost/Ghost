import semver from 'semver';
import { FakeServer } from '@/helpers/services/fake-server';
import { randomUUID } from 'node:crypto';
import type { UpdateCheckNotice, UpdateCheckNotification } from './notices';

export interface FakeUpdateCheckSettings {
  /** In priority order: each check is answered with the first whose range includes Ghost's version. */
  notifications: UpdateCheckNotice[];
}

export interface UpdateCheckRequest {
  ghostVersion: string | undefined;
}

const NOT_FOUND = {
  errors: [
    {
      status: 404,
      code: 'NotFoundError',
      title: 'NotFoundError',
      detail: 'No update notification found.',
    },
  ],
};

/**
 * A fake update-check service (updates.ghost.org) for Ghost's update check.
 * Like the real service, it answers `GET /?ghost_version=` with the first
 * notification for that version, or 404 when none matches or the version
 * isn't valid.
 */
export class FakeUpdateCheckServer extends FakeServer {
  private settings: FakeUpdateCheckSettings = { notifications: [] };
  private messageIds: string[] = [];
  private readonly _requests: UpdateCheckRequest[] = [];
  private readonly _served: UpdateCheckNotification[] = [];

  constructor(options: { port?: number } = {}) {
    super({ port: options.port, debugNamespace: 'e2e:fake-update-check-server' });
  }

  /** Ghost checks once as it boots; the `updateCheckNotifications` fixture option configures the fake before then. */
  configure(settings: Partial<FakeUpdateCheckSettings>): void {
    this.settings = { ...this.settings, ...settings };
    this.messageIds = this.settings.notifications.map(() => randomUUID());
  }

  get requests(): UpdateCheckRequest[] {
    return [...this._requests];
  }

  /** The notifications sent to Ghost, in order. */
  get served(): UpdateCheckNotification[] {
    return [...this._served];
  }

  /** The IDs of every message sent to Ghost, which Ghost stores as its notice IDs. */
  get servedMessageIds(): string[] {
    return this._served.flatMap(({ messages }) => messages.map(({ id }) => id));
  }

  protected setupRoutes(): void {
    this.app.get('/', (req, res) => {
      const ghostVersion =
        typeof req.query.ghost_version === 'string' ? req.query.ghost_version : undefined;
      this._requests.push({ ghostVersion });

      // Like the update check, match on the version without any pre-release part.
      const matchVersion = semver.coerce(ghostVersion)?.version;
      const notification = matchVersion ? this.match(matchVersion) : undefined;
      if (!notification) {
        res.status(404).json(NOT_FOUND);
        return;
      }

      this._served.push(notification);
      res.status(200).json(notification);
    });

    this.app.use((_req, res) => {
      res.status(404).json(NOT_FOUND);
    });
  }

  private match(ghostVersion: string): UpdateCheckNotification | undefined {
    for (const [index, notice] of this.settings.notifications.entries()) {
      const notification = notice(ghostVersion);
      const messages = notification.messages.filter((message) =>
        semver.satisfies(ghostVersion, message.version),
      );
      if (messages.length === 0) {
        continue;
      }

      return {
        ...notification,
        messages: messages.map((message, messageIndex) => ({
          ...message,
          id:
            messageIndex === 0
              ? this.messageIds[index]
              : `${this.messageIds[index]}-${messageIndex}`,
        })),
        next_check: Math.round(Date.now() / 1000) + 24 * 3600,
      };
    }

    return undefined;
  }
}
