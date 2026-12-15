import { createHash } from 'node:crypto';
import * as errors from '@tryghost/errors';
import type { GhostLogger } from '@tryghost/logging';
import ghostVersion from '@tryghost/version';
import { sign } from 'jsonwebtoken';
import type { SigningKeyProvider } from '../signing-keys/signing-key-service';

type SettingsCache = {
  get(key: string): unknown;
};

type Config = {
  get(key: string): unknown;
};

type RequestFn = (
  url: string,
  options: Record<string, unknown>,
) => Promise<{ statusCode: number; statusMessage?: string }>;

type PostsService = {
  stats: {
    getMostRecentlyPublishedPostDate(): Promise<Date | null>;
    getFirstPublishedPostDate(): Promise<Date | null>;
    getTotalPostsPublished(): Promise<number | null>;
  };
};

type MembersService = {
  stats: {
    getTotalMembers(): Promise<number>;
  };
};

type MrrByCurrency = {
  currency: string;
  mrr: number;
};

type StatsService = {
  api?: {
    mrr?: {
      getCurrentMrr(): Promise<MrrByCurrency[]>;
    };
  };
} | null;

type ExplorePayload = {
  ghost: string;
  site_uuid: unknown;
  url: unknown;
  theme: unknown;
  facebook: unknown;
  twitter: unknown;
  posts_total?: number | null;
  posts_last?: string | null;
  posts_first?: string | null;
  members_total?: number | null;
  mrr?: MrrByCurrency[] | null;
};

export type ExplorePingServiceDeps = {
  settingsCache: SettingsCache;
  config: Config;
  logging: Pick<GhostLogger, 'info' | 'warn'>;
  request: RequestFn;
  posts: PostsService;
  members: MembersService;
  statsService: StatsService;
  /** The explore purpose's keys, which sign each ping. */
  signingKeys: Pick<SigningKeyProvider, 'getSigningKey'>;
};

export class ExplorePingService {
  settingsCache: SettingsCache;
  config: Config;
  logging: Pick<GhostLogger, 'info' | 'warn'>;
  request: RequestFn;
  posts: PostsService;
  members: MembersService;
  statsService: StatsService;
  signingKeys: Pick<SigningKeyProvider, 'getSigningKey'>;

  constructor({
    settingsCache,
    config,
    logging,
    request,
    posts,
    members,
    statsService,
    signingKeys,
  }: ExplorePingServiceDeps) {
    this.settingsCache = settingsCache;
    this.config = config;
    this.logging = logging;
    this.request = request;
    this.posts = posts;
    this.members = members;
    this.statsService = statsService;
    this.signingKeys = signingKeys;
  }

  async constructPayload(): Promise<ExplorePayload> {
    const payload: ExplorePayload = {
      ghost: ghostVersion.full,
      site_uuid: this.settingsCache.get('site_uuid'),
      url: this.config.get('url'),
      theme: this.settingsCache.get('active_theme'),
      facebook: this.settingsCache.get('facebook'),
      twitter: this.settingsCache.get('twitter'),
    };

    try {
      const [totalPosts, lastPublishedAt, firstPublishedAt] = await Promise.all([
        this.posts.stats.getTotalPostsPublished(),
        this.posts.stats.getMostRecentlyPublishedPostDate(),
        this.posts.stats.getFirstPublishedPostDate(),
      ]);

      payload.posts_total = totalPosts;
      payload.posts_last = lastPublishedAt ? lastPublishedAt.toISOString() : null;
      payload.posts_first = firstPublishedAt ? firstPublishedAt.toISOString() : null;
    } catch (err) {
      this.logging.warn('Failed to fetch post statistics', {
        error: (err as Error).message,
        context: 'explore-ping-service',
      });
      payload.posts_total = null;
      payload.posts_last = null;
      payload.posts_first = null;
    }

    if (this.settingsCache.get('explore_ping_growth')) {
      try {
        const totalMembers = await this.members.stats.getTotalMembers();
        payload.members_total = totalMembers;

        // Only send real MRR data when Stripe is in live mode
        // When using test keys (stripe_connect_livemode is false/null), send empty array
        const isStripeLiveMode = this.settingsCache.get('stripe_connect_livemode') === true;
        if (isStripeLiveMode && this.statsService?.api?.mrr) {
          const mrrByCurrency = await this.statsService.api.mrr.getCurrentMrr();
          // Return array of {currency, mrr} objects
          payload.mrr = mrrByCurrency;
        } else {
          payload.mrr = [];
        }
      } catch (err) {
        this.logging.warn('Failed to fetch member statistics', {
          error: (err as Error).message,
          context: 'explore-ping-service',
        });
        payload.members_total = null;
        payload.mrr = null;
      }
    }

    return payload;
  }

  async makeRequest(
    exploreUrl: string,
    payload: ExplorePayload | Record<string, unknown>,
  ): Promise<{ statusCode: number; statusMessage?: string } | undefined> {
    const json = JSON.stringify(payload);
    this.logging.info('Pinging Explore with Payload', exploreUrl, json);
    const token = await this.signPing(exploreUrl, payload, json);

    try {
      const response = await this.request(exploreUrl, {
        method: 'POST',
        body: json,
        headers: {
          'Content-Type': 'application/json',
          ...(token === null ? {} : { 'X-Ghost-Explore-Token': token }),
        },
      });

      this.logging.info('Explore Response', response.statusCode, response.statusMessage);

      return response;
    } catch (err) {
      this.logging.warn('Explore Error', (err as Error).message);
    }
  }

  /**
   * A short-lived JWT that lets Explore check the ping came from the site it names and that
   * `body` is the body it signed; null when signing fails, so the ping goes out unsigned.
   */
  private async signPing(
    exploreUrl: string,
    payload: ExplorePayload | Record<string, unknown>,
    body: string,
  ): Promise<string | null> {
    try {
      const { url, site_uuid: siteUuid } = payload;
      if (typeof url !== 'string' || typeof siteUuid !== 'string') {
        throw new errors.IncorrectUsageError({
          message: 'An Explore ping needs a site URL and UUID to sign',
        });
      }

      // Explore keys were always 2048-bit, so jsonwebtoken's default refusal of
      // smaller keys applies; a smaller key fails here and the ping goes unsigned
      const { privateKey, kid } = await this.signingKeys.getSigningKey();
      return sign(
        { body_sha256: createHash('sha256').update(body, 'utf8').digest('base64url') },
        privateKey,
        {
          algorithm: 'RS256',
          keyid: kid,
          issuer: url,
          subject: siteUuid,
          audience: exploreUrl,
          expiresIn: '5m',
        },
      );
    } catch (err) {
      this.logging.warn('Failed to sign Explore ping, sending it unsigned', {
        // Whatever was thrown, this must not throw, or the ping wouldn't go out
        error: err instanceof Error ? err.message : String(err),
        context: 'explore-ping-service',
      });
      return null;
    }
  }

  async ping(): Promise<void> {
    const exploreUrl = this.config.get('explore:update_url') as string | undefined;
    if (!exploreUrl) {
      this.logging.warn('Explore URL not set');
      return;
    }

    if (!this.settingsCache.get('explore_ping')) {
      this.logging.info('Explore ping disabled');
      return;
    }

    const payload = await this.constructPayload();
    await this.makeRequest(exploreUrl, payload);
  }
}
