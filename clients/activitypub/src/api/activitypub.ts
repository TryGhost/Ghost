import { ActorProperties } from '@tryghost/admin-x-framework/api/activitypub';
import { z } from 'zod';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Actor = any;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Activity = any;

export interface Account {
  id: string;
  apId: string;
  name: string;
  handle: string;
  bio: string;
  url: string;
  avatarUrl: string;
  bannerImageUrl: string | null;
  customFields: Record<string, string>;
  postCount: number;
  likedCount: number;
  followingCount: number;
  followerCount: number;
  followsMe: boolean;
  followedByMe: boolean;
  blockedByMe: boolean;
  domainBlockedByMe: boolean;
  attachment: { name: string; value: string }[];
  blueskyEnabled?: boolean;
  blueskyHandleConfirmed?: boolean;
  blueskyHandle?: string | null;
  blueskyDomainHandle?: BlueskyDomainHandle | null;
}

/**
 * Whether the site's domain is (or is becoming) the Bluesky handle, or why it
 * can't be
 */
const blueskyDomainHandleSchema = z.object({
  domain: z.string(),
  status: z.enum(['claiming', 'active', 'unavailable', 'released']),
  reason: z.enum(['taken', 'not_reachable', 'dns_error', 'rejected']).nullable().catch(null),
  // Whether the domain is being set up as part of enabling Bluesky sharing
  automatic: z.boolean().catch(false),
});

export type BlueskyDomainHandle = z.infer<typeof blueskyDomainHandleSchema>;
export type BlueskyDomainHandleStatus = BlueskyDomainHandle['status'];
export type BlueskyDomainHandleReason = NonNullable<BlueskyDomainHandle['reason']>;

/**
 * Parse a domain handle from the ActivityPub service. Anything that isn't one
 * this version understands (eg a status added later) counts as no domain
 * handle yet
 */
function parseBlueskyDomainHandle(value: unknown): BlueskyDomainHandle | null {
  const result = blueskyDomainHandleSchema.safeParse(value);

  return result.success ? result.data : null;
}

/**
 * The domain that would become the Bluesky handle right now, so it's worth
 * offering: no other account uses it, and it reaches the ActivityPub service
 */
const blueskyDomainHandleCheckSchema = z.object({
  domain: z.string(),
  available: z.boolean(),
});

export type BlueskyDomainHandleCheck = z.infer<typeof blueskyDomainHandleCheckSchema>;

export interface BlueskyHandleDetails {
  /**
   * The confirmed Bluesky handle, or an empty string if it isn't confirmed yet
   */
  handle: string;
  /**
   * Undefined when the ActivityPub service predates domain handles
   */
  domainHandle?: BlueskyDomainHandle | null;
}

/**
 * Whether the ActivityPub service supports Bluesky domain handles. Services
 * that predate them leave `blueskyDomainHandle` out of the account entirely,
 * while newer ones always include it (as null until a domain is tried)
 */
export function supportsBlueskyDomainHandles(
  account: Pick<Account, 'blueskyDomainHandle'> | undefined,
): boolean {
  return account?.blueskyDomainHandle !== undefined;
}

export type AccountSearchResult = Pick<
  Account,
  'id' | 'name' | 'handle' | 'avatarUrl' | 'followedByMe' | 'blockedByMe' | 'domainBlockedByMe'
>;

export type ExploreAccount = Pick<
  Account,
  'id' | 'name' | 'handle' | 'avatarUrl' | 'bio' | 'url' | 'followedByMe'
>;

export interface TopicData {
  slug: string;
  name: string;
}

export interface GetTopicsResponse {
  topics: TopicData[];
}

export interface GetRecommendationsResponse {
  accounts: ExploreAccount[];
}

export interface SearchResults {
  accounts: AccountSearchResult[];
}

export interface Thread {
  posts: Post[];
}

export interface ReplyChainResponse {
  ancestors: {
    chain: Post[];
    hasMore: boolean;
  };
  post: Post;
  children: Array<{
    post: Post;
    chain: Post[];
    hasMore: boolean;
  }>;
  next: string | null;
}

/** `reader` returns an article's content in full, for the reader's iframe */
export type ReplyChainFormat = 'reader';

export type ActivityPubCollectionResponse<T> = { data: T[]; next: string | null };

export interface GetProfileFollowersResponse {
  followers: {
    actor: Actor;
    isFollowing: boolean;
  }[];
  next: string | null;
}

export interface GetProfileFollowingResponse {
  following: {
    actor: Actor;
    isFollowing: boolean;
  }[];
  next: string | null;
}

export interface GetProfilePostsResponse {
  posts: Activity[];
  next: string | null;
}

export type AccountFollowsType = 'following' | 'followers';

type GetAccountResponse = Account;

export interface AccountAlias {
  apId: string;
}

export interface AccountAliasesResponse {
  destination: {
    handle: string;
    apId: string;
  };
  aliases: AccountAlias[];
}

const accountMigrationStatusSchema = z
  .object({
    targetApId: z.url().nullable(),
    targetHandle: z.string().nullable().default(null),
    sent: z.boolean(),
  })
  .refine((status) => !status.sent || status.targetApId !== null, {
    message: 'A sent migration must have a destination',
  });

export type AccountMigrationStatus = z.infer<typeof accountMigrationStatusSchema>;

export const PostType = {
  Note: 0,
  Article: 1,
  Tombstone: 2,
} as const;

export type PostType = (typeof PostType)[keyof typeof PostType];

const replyContextAuthorSchema = z.object({
  name: z.string(),
  handle: z.string(),
  url: z.string(),
});

const inReplyToSchema = z.object({
  id: z.string().min(1),
  // Missing/invalid type → unknown (open current reply thread).
  type: z
    .union([
      z.literal(PostType.Note),
      z.literal(PostType.Article),
      z.literal(PostType.Tombstone),
      z.null(),
    ])
    .catch(null),
  author: replyContextAuthorSchema.nullable().catch(null),
});

export type InReplyTo = z.infer<typeof inReplyToSchema>;

/** Keep usable reply context; bad author → `author: null`; unusable → `null`. */
export function sanitizeInReplyTo(raw: unknown): InReplyTo | null {
  const parsed = inReplyToSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

const quoteAuthorSchema = z.object({
  name: z.string().catch(''),
  handle: z.string(),
  url: z.string().catch(''),
  avatarUrl: z.string().nullable().catch(null),
});

const quoteSchema = z.object({
  id: z.string().min(1),
  type: z.union([z.literal(PostType.Note), z.literal(PostType.Article)]),
  title: z.string().nullable().catch(null),
  excerpt: z.string().nullable().catch(null),
  content: z.string().nullable().catch(null),
  url: z.string().nullable().catch(null),
  sensitive: z.boolean().catch(false),
  contentWarning: z.string().nullable().catch(null),
  featureImageUrl: z.string().nullable().catch(null),
  publishedAt: z.string().nullable().catch(null),
  attachments: z
    .array(
      z.object({
        type: z.string(),
        mediaType: z.string(),
        name: z.string().catch(''),
        url: z.string(),
      }),
    )
    .catch([]),
  author: quoteAuthorSchema,
});

export type Quote = z.infer<typeof quoteSchema>;

/** The post this post quotes. Backends without quote support omit it; anything unusable → `null`. */
export function sanitizeQuote(raw: unknown): Quote | null {
  const parsed = quoteSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

function emptyAccountAliasesResponse(): AccountAliasesResponse {
  return {
    destination: {
      handle: '',
      apId: '',
    },
    aliases: [],
  };
}

function parseAccountAliasesResponse(json: object | null): AccountAliasesResponse {
  if (json === null || !('destination' in json)) {
    return emptyAccountAliasesResponse();
  }

  return {
    destination: json.destination as AccountAliasesResponse['destination'],
    aliases:
      'aliases' in json && Array.isArray(json.aliases) ? (json.aliases as AccountAlias[]) : [],
  };
}

export type FollowAccount = Pick<
  Account,
  'id' | 'name' | 'handle' | 'avatarUrl' | 'blockedByMe' | 'domainBlockedByMe'
> & { isFollowing: true };

export interface GetAccountFollowsResponse {
  accounts: FollowAccount[];
  next: string | null;
}

export interface Notification {
  id: string;
  type: 'like' | 'reply' | 'repost' | 'follow' | 'mention' | 'quote';
  actor: {
    id: string;
    name: string;
    url: string;
    handle: string;
    avatarUrl: string | null;
    followedByMe?: boolean;
  };
  post: null | {
    id: string;
    type: 'article' | 'note';
    title: string | null;
    content: string;
    url: string;
    sensitive?: boolean;
    contentWarning?: string | null;
    likeCount: number;
    likedByMe: boolean;
    repostCount: number;
    repostedByMe: boolean;
    replyCount: number;
    attachments?: {
      type: string;
      mediaType: string;
      name: string;
      url: string;
    }[];
  };
  inReplyTo: null | {
    id: string;
    type: 'article' | 'note';
    title: string | null;
    content: string;
    url: string;
    sensitive?: boolean;
    contentWarning?: string | null;
  };
  createdAt: string;
}

export interface GetNotificationsResponse {
  notifications: Notification[];
  next: string | null;
}

export interface GetNotificationsCountResponse {
  count: number;
}

export interface GetBlockedAccountsResponse {
  accounts: Account[];
  next: string | null;
}

export interface GetBlockedDomainsResponse {
  domains: Account[];
  next: string | null;
}

export interface SocialWebDomain {
  domain: string | null;
  handle: string;
  actorUrl: string;
}

export interface Preferences {
  showSensitiveMedia: boolean;
}

/**
 * Fails closed: anything the server doesn't explicitly confirm leaves sensitive
 * media hidden.
 */
function parsePreferences(json: object | null): Preferences {
  return {
    showSensitiveMedia:
      json !== null && 'showSensitiveMedia' in json && json.showSensitiveMedia === true,
  };
}

export interface Post {
  id: string;
  type: PostType;
  title: string;
  excerpt: string;
  summary: string | null;
  sensitive?: boolean;
  contentWarning?: string | null;
  content: string;
  url: string;
  featureImageUrl: string | null;
  publishedAt: string;
  likeCount: number;
  likedByMe: boolean;
  replyCount: number;
  readingTimeMinutes: number;
  attachments: {
    type: string;
    mediaType: string;
    name: string;
    url: string;
  }[];
  author: Pick<Account, 'id' | 'handle' | 'avatarUrl' | 'name' | 'url' | 'followedByMe'>;
  authoredByMe: boolean;
  repostCount: number;
  repostedByMe: boolean;
  repostedBy: Pick<Account, 'id' | 'handle' | 'avatarUrl' | 'name' | 'url' | 'followedByMe'> | null;
  /** Feed reply parent; not `Notification.inReplyTo`. `author: null` = unknown parent author. */
  inReplyTo?: InReplyTo | null;
  /** Approved quote (FEP-044f). Missing on ActivityPub servers without quote support. */
  quote?: Quote | null;
  metadata?: {
    ghostAuthors?: Array<{
      name: string;
      profile_image: string;
    }>;
  };
}

export interface PaginatedPostsResponse {
  posts: Post[];
  next: string | null;
}

export interface PaginatedAccountsResponse {
  accounts: Account[];
  next: string | null;
}

export interface PaginatedExploreAccountsResponse {
  accounts: ExploreAccount[];
  next: string | null;
}

export type ApiError = {
  message: string;
  statusCode: number;
  code?: string;
};

export const isApiError = (error: unknown): error is ApiError => {
  return (
    typeof error === 'object' &&
    error !== null &&
    'statusCode' in error &&
    'message' in error &&
    typeof error.statusCode === 'number' &&
    typeof error.message === 'string'
  );
};

export class ActivityPubAPI {
  private readonly apiUrl: URL;
  private readonly authApiUrl: URL;
  private readonly handle: string;
  private readonly fetch: (resource: URL, init?: RequestInit) => Promise<Response>;

  constructor(
    apiUrl: URL,
    authApiUrl: URL,
    handle: string,
    fetch: (resource: URL, init?: RequestInit) => Promise<Response> = window.fetch.bind(window),
  ) {
    this.apiUrl = apiUrl;
    this.authApiUrl = authApiUrl;
    this.handle = handle;
    this.fetch = fetch;
  }

  private async getToken(): Promise<string | null> {
    try {
      const response = await this.fetch(this.authApiUrl);
      const json = await response.json();
      return json?.identities?.[0]?.token || null;
    } catch {
      // TODO: Ping sentry?
      return null;
    }
  }

  private async fetchJSON(
    url: URL,
    method: 'DELETE' | 'GET' | 'POST' | 'PUT' = 'GET',
    body?: object,
  ): Promise<object | null> {
    const token = await this.getToken();
    const options: RequestInit = {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/activity+json',
      },
    };
    if (body) {
      options.body = JSON.stringify(body);
      (options.headers! as Record<string, string>)['Content-Type'] = 'application/json';
    }
    const response = await this.fetch(url, options);

    if (response.status === 204 || response.status === 202) {
      return null;
    }

    if (!response.ok) {
      const error: ApiError = {
        message: 'Something went wrong, please try again.',
        statusCode: response.status,
      };

      try {
        const json = await response.json();
        const errorMessage = json.message || json.error;

        if (errorMessage) {
          error.message = errorMessage;
        }

        if (json.code) {
          error.code = json.code;
        }
      } catch {
        // Leave the default message
      }

      throw error;
    }

    return await response.json();
  }

  async blockDomain(domain: URL): Promise<boolean> {
    const url = new URL(
      `.ghost/activitypub/v1/actions/block/domain/${encodeURIComponent(domain.href)}`,
      this.apiUrl,
    );
    await this.fetchJSON(url, 'POST');
    return true;
  }

  async unblockDomain(domain: URL): Promise<boolean> {
    const url = new URL(
      `.ghost/activitypub/v1/actions/unblock/domain/${encodeURIComponent(domain.href)}`,
      this.apiUrl,
    );
    await this.fetchJSON(url, 'POST');
    return true;
  }

  async block(id: URL): Promise<boolean> {
    const url = new URL(
      `.ghost/activitypub/v1/actions/block/${encodeURIComponent(id.href)}`,
      this.apiUrl,
    );
    await this.fetchJSON(url, 'POST');
    return true;
  }

  async unblock(id: URL): Promise<boolean> {
    const url = new URL(
      `.ghost/activitypub/v1/actions/unblock/${encodeURIComponent(id.href)}`,
      this.apiUrl,
    );
    await this.fetchJSON(url, 'POST');
    return true;
  }

  async follow(username: string): Promise<Actor> {
    const url = new URL(`.ghost/activitypub/v1/actions/follow/${username}`, this.apiUrl);
    const json = await this.fetchJSON(url, 'POST');
    return json as Actor;
  }

  async unfollow(username: string): Promise<Actor> {
    const url = new URL(`.ghost/activitypub/v1/actions/unfollow/${username}`, this.apiUrl);
    const json = await this.fetchJSON(url, 'POST');
    return json as Actor;
  }

  async like(id: string): Promise<void> {
    const url = new URL(
      `.ghost/activitypub/v1/actions/like/${encodeURIComponent(id)}`,
      this.apiUrl,
    );
    await this.fetchJSON(url, 'POST');
  }

  async unlike(id: string): Promise<void> {
    const url = new URL(
      `.ghost/activitypub/v1/actions/unlike/${encodeURIComponent(id)}`,
      this.apiUrl,
    );
    await this.fetchJSON(url, 'POST');
  }

  async repost(id: string): Promise<void> {
    const url = new URL(
      `.ghost/activitypub/v1/actions/repost/${encodeURIComponent(id)}`,
      this.apiUrl,
    );
    await this.fetchJSON(url, 'POST');
  }

  async derepost(id: string): Promise<void> {
    const url = new URL(
      `.ghost/activitypub/v1/actions/derepost/${encodeURIComponent(id)}`,
      this.apiUrl,
    );
    await this.fetchJSON(url, 'POST');
  }

  async reply(
    id: string,
    content: string,
    image?: { url: string; altText?: string },
  ): Promise<Activity> {
    const url = new URL(
      `.ghost/activitypub/v1/actions/reply/${encodeURIComponent(id)}`,
      this.apiUrl,
    );
    const body: { content: string; image?: { url: string; altText?: string } } = { content };
    if (image) {
      body.image = image;
    }
    const response = await this.fetchJSON(url, 'POST', body);
    return response;
  }

  async note(content: string, image?: { url: string; altText?: string }): Promise<Post> {
    const url = new URL('.ghost/activitypub/v1/actions/note', this.apiUrl);
    const body: { content: string; image?: { url: string; altText?: string } } = { content };
    if (image) {
      body.image = image;
    }
    const response = await this.fetchJSON(url, 'POST', body);
    return (response as { post: Post }).post;
  }

  /**
   * Quote a post (FEP-044f). Rejects with an `ApiError` carrying
   * `statusCode` 403 when the author doesn't allow quotes or a block applies.
   */
  async quote(
    id: string,
    content: string,
    image?: { url: string; altText?: string },
  ): Promise<Post> {
    const url = new URL(
      `.ghost/activitypub/v1/actions/quote/${encodeURIComponent(id)}`,
      this.apiUrl,
    );
    const body: { content: string; image?: { url: string; altText?: string } } = { content };
    if (image) {
      body.image = image;
    }
    const response = await this.fetchJSON(url, 'POST', body);
    return (response as { post: Post }).post;
  }

  async delete(id: string): Promise<void> {
    const url = new URL(`.ghost/activitypub/v1/post/${encodeURIComponent(id)}`, this.apiUrl);
    await this.fetchJSON(url, 'DELETE');
  }

  get userApiUrl() {
    return new URL(`.ghost/activitypub/users/${this.handle}`, this.apiUrl);
  }

  async getUser() {
    const json = await this.fetchJSON(this.userApiUrl);
    return json as ActorProperties;
  }

  get searchApiUrl() {
    return new URL('.ghost/activitypub/v1/actions/search', this.apiUrl);
  }

  async search(query: string): Promise<SearchResults> {
    const url = this.searchApiUrl;

    url.searchParams.set('query', query);

    const json = await this.fetchJSON(url, 'GET');

    if (json && 'accounts' in json) {
      return json as SearchResults;
    }

    return {
      accounts: [],
    };
  }

  async getThread(id: string): Promise<Thread> {
    const url = new URL(`.ghost/activitypub/v1/thread/${encodeURIComponent(id)}`, this.apiUrl);
    const json = await this.fetchJSON(url);
    return json as Thread;
  }

  async getAccount(handle: string): Promise<GetAccountResponse> {
    const url = new URL(`.ghost/activitypub/v1/account/${handle}`, this.apiUrl);
    const json = await this.fetchJSON(url);
    const account = json as GetAccountResponse;

    // Only there for the site's own account, and only with ActivityPub
    // services that support domain handles
    if (json !== null && 'blueskyDomainHandle' in json) {
      account.blueskyDomainHandle = parseBlueskyDomainHandle(json.blueskyDomainHandle);
    }

    return account;
  }

  async getAccountFollows(
    handle: string,
    type: AccountFollowsType,
    next?: string,
  ): Promise<GetAccountFollowsResponse> {
    const url = new URL(`.ghost/activitypub/v1/account/${handle}/follows/${type}`, this.apiUrl);
    if (next) {
      url.searchParams.set('next', next);
    }

    const json = await this.fetchJSON(url);

    if (json === null) {
      return {
        accounts: [],
        next: null,
      };
    }

    if (!('accounts' in json)) {
      return {
        accounts: [],
        next: null,
      };
    }

    const accounts = Array.isArray(json.accounts) ? json.accounts : [];
    const nextPage = 'next' in json && typeof json.next === 'string' ? json.next : null;

    return {
      accounts,
      next: nextPage,
    };
  }

  async getAccountAliases(): Promise<AccountAliasesResponse> {
    const url = new URL('.ghost/activitypub/v1/aliases', this.apiUrl);
    const json = await this.fetchJSON(url);

    return parseAccountAliasesResponse(json);
  }

  async getAccountMigration(): Promise<AccountMigrationStatus> {
    const url = new URL('.ghost/activitypub/v1/migration', this.apiUrl);
    return accountMigrationStatusSchema.parse(await this.fetchJSON(url));
  }

  async moveAccount(targetHandle: string): Promise<AccountMigrationStatus> {
    const url = new URL('.ghost/activitypub/v1/migration', this.apiUrl);
    return accountMigrationStatusSchema.parse(
      await this.fetchJSON(url, 'POST', {
        targetHandle,
      }),
    );
  }

  async getDomain(): Promise<SocialWebDomain> {
    const url = new URL('.ghost/activitypub/v1/domain', this.apiUrl);
    const json = await this.fetchJSON(url);

    return json as SocialWebDomain;
  }

  async updateDomain(domain: string | null): Promise<SocialWebDomain> {
    const url = new URL('.ghost/activitypub/v1/domain', this.apiUrl);
    const json = await this.fetchJSON(url, 'PUT', { domain });

    return json as SocialWebDomain;
  }

  async validateDomain(domain: string): Promise<SocialWebDomain> {
    const url = new URL('.ghost/activitypub/v1/domain/validate', this.apiUrl);
    const json = await this.fetchJSON(url, 'POST', { domain });

    return json as SocialWebDomain;
  }

  async addAccountAlias(sourceHandle: string): Promise<AccountAliasesResponse> {
    const url = new URL('.ghost/activitypub/v1/aliases', this.apiUrl);
    const json = await this.fetchJSON(url, 'POST', { sourceHandle });

    return parseAccountAliasesResponse(json);
  }

  async removeAccountAlias(actorUri: string): Promise<AccountAliasesResponse> {
    const url = new URL('.ghost/activitypub/v1/aliases', this.apiUrl);
    const json = await this.fetchJSON(url, 'DELETE', { actorUri });

    return parseAccountAliasesResponse(json);
  }

  async getFeed(next?: string): Promise<PaginatedPostsResponse> {
    return this.getPaginatedPosts('.ghost/activitypub/v1/feed/notes', next);
  }

  async getInbox(next?: string): Promise<PaginatedPostsResponse> {
    return this.getPaginatedPosts('.ghost/activitypub/v1/feed/reader', next);
  }

  async getDiscoveryFeed(topic: string, next?: string): Promise<PaginatedPostsResponse> {
    const endpoint = `.ghost/activitypub/v1/feed/discover/${topic}`;
    return this.getPaginatedPosts(endpoint, next);
  }

  async getExploreAccounts(
    topic: string,
    next?: string,
  ): Promise<PaginatedExploreAccountsResponse> {
    const endpoint = `.ghost/activitypub/v1/explore/${topic}`;
    return this.getPaginatedExploreAccounts(endpoint, next);
  }

  async getTopics(): Promise<GetTopicsResponse> {
    const url = new URL('.ghost/activitypub/v1/topics', this.apiUrl);
    const json = await this.fetchJSON(url);
    return {
      topics: json && 'topics' in json && Array.isArray(json.topics) ? json.topics : [],
    };
  }

  async getRecommendations(limit?: number): Promise<GetRecommendationsResponse> {
    const url = new URL('.ghost/activitypub/v1/recommendations', this.apiUrl);
    if (limit) {
      url.searchParams.set('limit', limit.toString());
    }
    const json = await this.fetchJSON(url);
    return {
      accounts: json && 'accounts' in json && Array.isArray(json.accounts) ? json.accounts : [],
    };
  }

  async getPostsByAccount(handle: string, next?: string): Promise<PaginatedPostsResponse> {
    return this.getPaginatedPosts(`.ghost/activitypub/v1/posts/${handle}`, next);
  }

  async getRepliesByAccount(handle: string, next?: string): Promise<PaginatedPostsResponse> {
    return this.getPaginatedPosts(`.ghost/activitypub/v1/posts/${handle}/replies`, next);
  }

  async getPostsLikedByAccount(next?: string): Promise<PaginatedPostsResponse> {
    return this.getPaginatedPosts(`.ghost/activitypub/v1/posts/me/liked`, next);
  }

  private async getPaginatedPosts(
    endpoint: string,
    next?: string,
  ): Promise<PaginatedPostsResponse> {
    const url = new URL(endpoint, this.apiUrl);

    if (next) {
      url.searchParams.set('next', next);
    }

    const json = await this.fetchJSON(url);

    if (json === null || !('posts' in json)) {
      return {
        posts: [],
        next: null,
      };
    }

    const posts = Array.isArray(json.posts) ? json.posts : [];
    const nextPage = 'next' in json && typeof json.next === 'string' ? json.next : null;

    return {
      posts,
      next: nextPage,
    };
  }

  async getNotifications(next?: string): Promise<GetNotificationsResponse> {
    const url = new URL('.ghost/activitypub/v1/notifications', this.apiUrl);
    if (next) {
      url.searchParams.set('next', next);
    }

    const json = await this.fetchJSON(url);

    if (json === null) {
      return {
        notifications: [],
        next: null,
      };
    }

    if (!('notifications' in json)) {
      return {
        notifications: [],
        next: null,
      };
    }

    const notifications = Array.isArray(json.notifications) ? json.notifications : [];
    const nextPage = 'next' in json && typeof json.next === 'string' ? json.next : null;

    return {
      notifications,
      next: nextPage,
    };
  }

  async getNotificationsCount(): Promise<GetNotificationsCountResponse> {
    const url = new URL('.ghost/activitypub/v1/notifications/unread/count', this.apiUrl);

    const json = await this.fetchJSON(url);

    if (json === null) {
      return {
        count: 0,
      };
    }

    const count =
      typeof (json as Record<string, unknown>).count === 'number'
        ? (json as { count: number }).count
        : 0;

    return { count };
  }

  async getPreferences(): Promise<Preferences> {
    const url = new URL('.ghost/activitypub/v1/preferences', this.apiUrl);

    return parsePreferences(await this.fetchJSON(url));
  }

  async updatePreferences(preferences: Preferences): Promise<Preferences> {
    const url = new URL('.ghost/activitypub/v1/preferences', this.apiUrl);
    const json = await this.fetchJSON(url, 'PUT', preferences);

    // A body-less success means the write was accepted but not echoed back,
    // so the submitted value is what's now stored. Parsing null here would
    // silently report the preference as disabled.
    if (json === null) {
      return preferences;
    }

    return parsePreferences(json);
  }

  async resetNotificationsCount() {
    const url = new URL('.ghost/activitypub/v1/notifications/unread/reset', this.apiUrl);

    await this.fetchJSON(url, 'PUT');

    return true;
  }

  async getBlockedAccounts(next?: string): Promise<GetBlockedAccountsResponse> {
    const url = new URL('.ghost/activitypub/v1/blocks/accounts', this.apiUrl);
    if (next) {
      url.searchParams.set('next', next);
    }

    const json = await this.fetchJSON(url);

    if (json === null) {
      return {
        accounts: [],
        next: null,
      };
    }

    const accounts =
      'blocked_accounts' in json && Array.isArray(json.blocked_accounts)
        ? (json.blocked_accounts as Account[])
        : [];
    const nextPage = 'next' in json && typeof json.next === 'string' ? json.next : null;

    return {
      accounts,
      next: nextPage,
    };
  }

  async getBlockedDomains(next?: string): Promise<GetBlockedDomainsResponse> {
    const url = new URL('.ghost/activitypub/v1/blocks/domains', this.apiUrl);
    if (next) {
      url.searchParams.set('next', next);
    }

    const json = await this.fetchJSON(url);

    if (json === null) {
      return {
        domains: [],
        next: null,
      };
    }

    const domains =
      'blocked_domains' in json && Array.isArray(json.blocked_domains)
        ? (json.blocked_domains as Account[])
        : [];

    const nextPage = 'next' in json && typeof json.next === 'string' ? json.next : null;

    return {
      domains,
      next: nextPage,
    };
  }

  private async getPaginatedExploreAccounts(
    endpoint: string,
    next?: string,
  ): Promise<PaginatedExploreAccountsResponse> {
    const url = new URL(endpoint, this.apiUrl);

    if (next) {
      url.searchParams.set('next', next);
    }

    const json = await this.fetchJSON(url);

    if (json === null || !('accounts' in json)) {
      return {
        accounts: [],
        next: null,
      };
    }

    const accounts = Array.isArray(json.accounts) ? json.accounts : [];
    const nextPage = 'next' in json && typeof json.next === 'string' ? json.next : null;

    return {
      accounts,
      next: nextPage,
    };
  }

  async getPost(id: string): Promise<Post> {
    const url = new URL(`.ghost/activitypub/v1/post/${encodeURIComponent(id)}`, this.apiUrl);
    const json = await this.fetchJSON(url);
    return json as Post;
  }

  async getReplies(
    postApId: string,
    next?: string,
    format?: ReplyChainFormat,
  ): Promise<ReplyChainResponse> {
    const url = new URL(
      `.ghost/activitypub/v1/replies/${encodeURIComponent(postApId)}`,
      this.apiUrl,
    );
    if (next) {
      url.searchParams.set('next', next);
    }
    if (format) {
      url.searchParams.set('format', format);
    }
    const json = await this.fetchJSON(url);
    return json as ReplyChainResponse;
  }

  async updateAccount({
    name,
    username,
    bio,
    avatarUrl,
    bannerImageUrl,
  }: {
    name: string;
    username: string;
    bio: string;
    avatarUrl: string;
    bannerImageUrl: string;
  }) {
    const url = new URL(`.ghost/activitypub/v1/account`, this.apiUrl);

    await this.fetchJSON(url, 'PUT', {
      name,
      username,
      bio,
      avatarUrl,
      bannerImageUrl,
    });
  }

  async upload(file: File): Promise<string> {
    const url = new URL('.ghost/activitypub/v1/upload/image', this.apiUrl);
    const formData = new FormData();
    formData.append('file', file);

    const token = await this.getToken();
    const response = await this.fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
      },
      body: formData,
    });

    if (!response.ok) {
      throw {
        message: 'Upload failed',
        statusCode: response.status,
      };
    }

    const json = await response.json();
    return json.fileUrl;
  }

  async enableBluesky() {
    const url = new URL('.ghost/activitypub/v2/actions/bluesky/enable', this.apiUrl);

    await this.fetchJSON(url, 'POST');
  }

  async disableBluesky() {
    const url = new URL('.ghost/activitypub/v2/actions/bluesky/disable', this.apiUrl);

    await this.fetchJSON(url, 'POST');
  }

  async confirmBlueskyHandle(): Promise<BlueskyHandleDetails> {
    const url = new URL('.ghost/activitypub/v2/actions/bluesky/confirm-handle', this.apiUrl);

    return this.parseBlueskyHandleDetails(await this.fetchJSON(url, 'POST'));
  }

  async claimBlueskyDomainHandle(): Promise<BlueskyHandleDetails> {
    const url = new URL('.ghost/activitypub/v2/actions/bluesky/domain-handle', this.apiUrl);

    return this.parseBlueskyHandleDetails(await this.fetchJSON(url, 'POST'));
  }

  async checkBlueskyDomainHandle(): Promise<BlueskyDomainHandleCheck> {
    const url = new URL('.ghost/activitypub/v2/actions/bluesky/domain-handle/check', this.apiUrl);

    return blueskyDomainHandleCheckSchema.parse(await this.fetchJSON(url, 'POST'));
  }

  private parseBlueskyHandleDetails(json: object | null): BlueskyHandleDetails {
    const handle =
      json !== null && 'handle' in json && typeof json.handle === 'string' ? json.handle : '';

    // Older ActivityPub services leave it out entirely
    if (json === null || !('domainHandle' in json)) {
      return { handle };
    }

    return { handle, domainHandle: parseBlueskyDomainHandle(json.domainHandle) };
  }
}
