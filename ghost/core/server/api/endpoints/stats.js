const omit = require('lodash/omit');
const nql = require('@tryghost/nql');
const { getUsedKeys } = require('@tryghost/mongo-utils');
const statsService = require('../../services/stats').default;
const { listedPosts } = require('./utils/listed-posts');

// Every staff user sees the same stats, and permissions run before the cache
const cacheOptions = (frame) => omit(frame.options, 'context');

// The API pipeline keeps each method's cache by reference when it builds the
// controller, before boot initializes Stats. Resolve the optional stats cache
// per request instead. Without one, a miss lets the pipeline run the query
// once itself, as it does for a method with no cache.
const statsCache = {
  get(key, fetchData) {
    const adapter = statsService.service.cache;
    return adapter ? adapter.get(key, fetchData) : undefined;
  },
  set(key, value) {
    const adapter = statsService.service.cache;
    return adapter ? adapter.set(key, value) : undefined;
  },
};

// A batch route counts only the posts the caller lists, so it is cached in its query, keyed on
// those posts, which callers who list the same posts share
async function cachedForPosts(keyData, fetchData) {
  const key = JSON.stringify(keyData);
  const cached = await statsCache.get(key, fetchData);
  if (cached) {
    return cached;
  }
  const result = await fetchData();
  await statsCache.set(key, result);
  return result;
}

// Period pages must not be mixed with cached pages from different points in time.
const newsletterBasicCache = {
  get(key, getResponse) {
    return JSON.parse(key).options.page === undefined
      ? statsCache.get(key, getResponse)
      : undefined;
  },
  set(key, response) {
    if (JSON.parse(key).options.page === undefined) {
      return statsCache.set(key, response);
    }
  },
};

// Hiding or showing a comment changes only its status, and every status but deleted
// is counted, so only a status filter changes. An invalid filter is left to the query.
const filtersOnCommentStatus = (filter) => {
  try {
    return getUsedKeys(nql(filter).parse()).includes('status');
  } catch {
    return true;
  }
};

const commentsStatsCache = {
  get(key, getResponse) {
    const { filter } = JSON.parse(key).options;
    return filter && filtersOnCommentStatus(filter) ? undefined : statsCache.get(key, getResponse);
  },
  set(key, response) {
    const { filter } = JSON.parse(key).options;
    if (!filter || !filtersOnCommentStatus(filter)) {
      return statsCache.set(key, response);
    }
  },
};

/**
 * @param {'getCommentsOverview' | 'getCommentsTopPosts' | 'getCommentsTopCommenters'} serviceMethod
 * @param {string[]} [extraOptions]
 */
function commentsStatsEndpoint(serviceMethod, extraOptions = []) {
  const options = ['date_from', 'date_to', 'timezone', 'filter', ...extraOptions];
  return {
    headers: {
      cacheInvalidate: false,
    },
    options,
    permissions: {
      docName: 'comments',
      method: 'browse',
    },
    cache: commentsStatsCache,
    generateCacheKeyData(frame) {
      return {
        method: serviceMethod,
        options: Object.fromEntries(options.map((option) => [option, frame.options[option]])),
      };
    },
    async query(frame) {
      const result = await statsService.service.api[serviceMethod](frame.options);
      return {
        data: result.data ?? [result],
        // Admin must detect support: older endpoints silently ignore filter.
        meta: { filters: true },
      };
    },
  };
}

/** @type {import('@tryghost/api-framework').Controller} */
const controller = {
  docName: 'stats',
  memberCountHistory: {
    headers: {
      cacheInvalidate: false,
    },
    permissions: {
      docName: 'members',
      method: 'browse',
    },
    options: ['date_from'],
    cache: statsCache,
    generateCacheKeyData(frame) {
      return {
        method: 'memberCountHistory',
        options: cacheOptions(frame),
      };
    },
    async query(frame) {
      return await statsService.service.api.getMemberCountHistory({
        dateFrom: frame?.options?.date_from,
      });
    },
  },
  mrr: {
    headers: {
      cacheInvalidate: false,
    },
    permissions: {
      docName: 'members',
      method: 'browse',
    },
    options: ['date_from'],
    cache: statsCache,
    generateCacheKeyData(frame) {
      return {
        method: 'mrr',
        options: cacheOptions(frame),
      };
    },
    async query(frame) {
      return await statsService.service.api.getMRRHistory({
        dateFrom: frame?.options?.date_from,
      });
    },
  },
  subscriptions: {
    headers: {
      cacheInvalidate: false,
    },
    permissions: {
      docName: 'members',
      method: 'browse',
    },
    cache: statsCache,
    generateCacheKeyData() {
      return {
        method: 'subscriptions',
      };
    },
    async query() {
      return await statsService.service.api.getSubscriptionCountHistory();
    },
  },
  referrersHistory: {
    headers: {
      cacheInvalidate: false,
    },
    data: ['id'],
    // Returns MRR, so it needs the same permission as the mrr endpoint
    permissions: {
      docName: 'members',
      method: 'browse',
    },
    cache: statsCache,
    generateCacheKeyData() {
      return {
        method: 'referrersHistory',
      };
    },
    async query() {
      return await statsService.service.api.getReferrersHistory();
    },
  },
  topContent: {
    headers: {
      cacheInvalidate: false,
    },
    options: [
      'date_from',
      'date_to',
      'timezone',
      'member_status',
      'post_type',
      'post_uuid',
      'pathname',
      'device',
      'location',
      'source',
      'gift_link',
      'utm_source',
      'utm_medium',
      'utm_campaign',
      'utm_content',
      'utm_term',
    ],
    permissions: {
      method: 'browse',
    },
    cache: statsCache,
    generateCacheKeyData(frame) {
      return {
        method: 'topContent',
        options: cacheOptions(frame),
      };
    },
    async query(frame) {
      return await statsService.service.api.getTopContent(frame.options);
    },
  },
  commentsOverview: commentsStatsEndpoint('getCommentsOverview'),
  commentsTopPosts: commentsStatsEndpoint('getCommentsTopPosts', ['limit']),
  commentsTopCommenters: commentsStatsEndpoint('getCommentsTopCommenters', ['limit']),
  topPosts: {
    headers: {
      cacheInvalidate: false,
    },
    options: ['order', 'limit', 'date_from', 'date_to', 'timezone', 'post_type'],
    // Returns MRR, so it needs the same permission as the mrr endpoint
    permissions: {
      docName: 'members',
      method: 'browse',
    },
    cache: statsCache,
    generateCacheKeyData(frame) {
      return {
        method: 'topPosts',
        options: {
          order: frame.options.order,
          limit: frame.options.limit,
          date_from: frame.options.date_from,
          date_to: frame.options.date_to,
          timezone: frame.options.timezone,
          post_type: frame.options.post_type,
        },
      };
    },
    async query(frame) {
      return await statsService.service.api.getTopPosts(frame.options);
    },
  },
  topPostsViews: {
    headers: {
      cacheInvalidate: false,
    },
    options: ['order', 'limit', 'date_from', 'date_to', 'timezone'],
    permissions: {
      method: 'browse',
    },
    cache: statsCache,
    generateCacheKeyData(frame) {
      return {
        method: 'topPostsViews',
        options: {
          order: frame.options.order,
          limit: frame.options.limit,
          date_from: frame.options.date_from,
          date_to: frame.options.date_to,
          timezone: frame.options.timezone,
        },
      };
    },
    async query(frame) {
      return await statsService.service.api.getTopPostsViews(frame.options);
    },
  },
  newsletterStats: {
    headers: {
      cacheInvalidate: false,
    },
    options: ['order', 'limit', 'date_from', 'date_to', 'timezone', 'newsletter_id'],
    permissions: {
      method: 'browse',
    },
    cache: statsCache,
    generateCacheKeyData(frame) {
      return {
        method: 'getNewsletterStats',
        options: {
          order: frame.options.order,
          limit: frame.options.limit,
          date_from: frame.options.date_from,
          date_to: frame.options.date_to,
          timezone: frame.options.timezone,
          newsletter_id: frame.options.newsletter_id,
        },
      };
    },
    async query(frame) {
      return await statsService.service.api.getNewsletterStats(frame.options);
    },
  },
  newsletterBasicStats: {
    headers: {
      cacheInvalidate: false,
    },
    options: [
      'order',
      'limit',
      'page',
      'after_id',
      'after_date',
      'date_from',
      'date_to',
      'timezone',
      'newsletter_id',
    ],
    permissions: {
      method: 'browse',
    },
    cache: newsletterBasicCache,
    generateCacheKeyData(frame) {
      return {
        method: 'getNewsletterBasicStats',
        options: {
          order: frame.options.order,
          limit: frame.options.limit,
          page: frame.options.page,
          after_id: frame.options.after_id,
          after_date: frame.options.after_date,
          date_from: frame.options.date_from,
          date_to: frame.options.date_to,
          timezone: frame.options.timezone,
          newsletter_id: frame.options.newsletter_id,
        },
      };
    },
    async query(frame) {
      return await statsService.service.api.getNewsletterBasicStats(frame.options);
    },
  },
  newsletterClickStats: {
    headers: {
      cacheInvalidate: false,
    },
    options: ['newsletter_id', 'post_ids', 'fail_on_error'],
    permissions: {
      method: 'browse',
    },
    cache: statsCache,
    generateCacheKeyData(frame) {
      return {
        method: 'getNewsletterClickStats',
        options: {
          newsletter_id: frame.options.newsletter_id,
          post_ids: frame.options.post_ids,
          fail_on_error: frame.options.fail_on_error,
        },
      };
    },
    async query(frame) {
      return await statsService.service.api.getNewsletterClickStats(frame.options);
    },
  },
  subscriberCount: {
    headers: {
      cacheInvalidate: false,
    },
    options: ['date_from', 'date_to', 'newsletter_id'],
    permissions: {
      method: 'browse',
    },
    cache: statsCache,
    generateCacheKeyData(frame) {
      return {
        method: 'getNewsletterSubscriberStats',
        options: {
          date_from: frame.options.date_from,
          date_to: frame.options.date_to,
          newsletter_id: frame.options.newsletter_id,
        },
      };
    },
    async query(frame) {
      return await statsService.service.api.getNewsletterSubscriberStats(frame.options);
    },
  },
  postReferrers: {
    headers: {
      cacheInvalidate: false,
    },
    options: ['order', 'limit', 'date_from', 'date_to', 'timezone'],
    data: ['id'],
    validation: {
      data: {
        id: {
          type: 'string',
          required: true,
        },
      },
    },
    // Returns MRR, so it needs the same permission as the mrr endpoint
    permissions: {
      docName: 'members',
      method: 'browse',
    },
    cache: statsCache,
    generateCacheKeyData(frame) {
      return {
        method: 'postReferrers',
        data: {
          id: frame.data.id,
        },
      };
    },
    async query(frame) {
      return await statsService.service.api.getReferrersForPost(frame.data.id, frame.options);
    },
  },
  postGrowthStats: {
    headers: {
      cacheInvalidate: false,
    },
    data: ['id'],
    validation: {
      data: {
        id: {
          type: 'string',
          required: true,
        },
      },
    },
    // Returns MRR, so it needs the same permission as the mrr endpoint
    permissions: {
      docName: 'members',
      method: 'browse',
    },
    cache: statsCache,
    generateCacheKeyData(frame) {
      return {
        method: 'postGrowthStats',
        data: {
          id: frame.data.id,
        },
      };
    },
    async query(frame) {
      return await statsService.service.api.getGrowthStatsForPost(frame.data.id);
    },
  },
  postStats: {
    headers: {
      cacheInvalidate: false,
    },
    data: ['id'],
    validation: {
      data: {
        id: {
          type: 'string',
          required: true,
        },
      },
    },
    // One post's stats: an app needs post:read_stats on top of reading that post
    permissions: {
      docName: 'posts',
      method: 'read',
      finerScope: 'post:read_stats',
      identifier: (frame) => frame.data.id,
    },
    cache: statsCache,
    generateCacheKeyData(frame) {
      return {
        method: 'getPostStats',
        data: {
          id: frame.data.id,
        },
      };
    },
    async query(frame) {
      return await statsService.service.api.getPostStats(frame.data.id);
    },
  },
  postsVisitorCounts: {
    headers: {
      cacheInvalidate: false,
    },
    data: ['postUuids'],
    validation: {
      data: {
        postUuids: {
          type: 'array',
          required: true,
        },
      },
    },
    // Counts for a batch of posts: an app needs post:read_stats on top of listing posts, and
    // the counts are only for the posts the caller's list would include
    permissions: {
      docName: 'posts',
      method: 'browse',
      finerScope: 'post:read_stats',
    },
    async query(frame) {
      const postUuids = await listedPosts(frame, 'uuid', frame.data.postUuids);
      return cachedForPosts({ method: 'getPostsVisitorCounts', data: { postUuids } }, async () => {
        const visitorCounts = await statsService.service.api.getPostsVisitorCounts(postUuids);

        // Return in format expected by serializer
        return {
          data: [visitorCounts],
        };
      });
    },
  },
  postsMemberCounts: {
    headers: {
      cacheInvalidate: false,
    },
    data: ['postIds'],
    validation: {
      data: {
        postIds: {
          type: 'array',
          required: true,
        },
      },
    },
    // Counts for a batch of posts: an app needs post:read_stats on top of listing posts, and
    // the counts are only for the posts the caller's list would include
    permissions: {
      docName: 'posts',
      method: 'browse',
      finerScope: 'post:read_stats',
    },
    async query(frame) {
      const postIds = await listedPosts(frame, 'id', frame.data.postIds);
      return cachedForPosts({ method: 'getPostsMemberCounts', data: { postIds } }, async () => {
        const memberCounts = await statsService.service.api.getPostsMemberCounts(postIds);

        // Return in format expected by serializer
        return {
          data: [memberCounts],
        };
      });
    },
  },
  topSourcesGrowth: {
    headers: {
      cacheInvalidate: false,
    },
    options: ['order', 'limit', 'date_from', 'date_to', 'timezone', 'member_status'],
    // Returns MRR, so it needs the same permission as the mrr endpoint
    permissions: {
      docName: 'members',
      method: 'browse',
    },
    cache: statsCache,
    generateCacheKeyData(frame) {
      return {
        method: 'topSourcesGrowth',
        options: {
          order: frame.options.order,
          limit: frame.options.limit,
          date_from: frame.options.date_from,
          date_to: frame.options.date_to,
          timezone: frame.options.timezone,
          member_status: frame.options.member_status,
        },
      };
    },
    async query(frame) {
      return await statsService.service.api.getTopSourcesWithRange(frame.options);
    },
  },
};

module.exports = controller;
