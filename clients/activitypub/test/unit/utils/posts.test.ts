import { beforeEach, describe, expect, test } from 'vitest';
import { Post, PostType } from '../../../src/api/activitypub';
import { mapPostToActivity } from '../../../src/utils/posts';

describe('mapPostToActivity', function () {
  let post: Post;

  beforeEach(function () {
    post = {
      id: '123',
      type: PostType.Article,
      title: 'Test Post',
      excerpt: 'Test Excerpt',
      summary: 'Test Summary',
      sensitive: false,
      contentWarning: null,
      content: 'Test Content',
      url: 'https://example.com/posts/123',
      featureImageUrl: 'https://example.com/posts/123/feature.jpg',
      publishedAt: '2024-01-01T00:00:00Z',
      likeCount: 2,
      likedByMe: true,
      replyCount: 3,
      readingTimeMinutes: 4,
      attachments: [
        {
          type: 'Image',
          mediaType: 'image/jpeg',
          name: 'test.jpg',
          url: 'https://example.com/test.jpg',
        },
        {
          type: 'Image',
          mediaType: 'image/jpeg',
          name: 'test1.jpg',
          url: 'https://example.com/test1.jpg',
        },
      ],
      author: {
        id: 'https://example.com/users/123',
        handle: '@testuser@example.com',
        avatarUrl: 'https://example.com/users/123/avatar.jpg',
        name: 'Test User',
        url: 'https://example.com/users/123',
        followedByMe: false,
      },
      authoredByMe: true,
      repostCount: 5,
      repostedByMe: false,
      repostedBy: null,
    };
  });

  test('it sets the correct activity type', function () {
    expect(mapPostToActivity(post).type).toBe('Create');

    expect(
      mapPostToActivity({
        ...post,
        repostedBy: {
          id: 'https://example.com/users/456',
          handle: '@testuser2@example.com',
          avatarUrl: 'https://example.com/users/456/avatar.jpg',
          name: 'Test User 2',
          url: 'https://example.com/users/456',
          followedByMe: true,
        },
      }).type,
    ).toBe('Announce');
  });

  test('it sets the correct actor', function () {
    let actor = mapPostToActivity(post).actor;

    expect(actor.id).toBe('https://example.com/users/123');
    expect(actor.icon.url).toBe('https://example.com/users/123/avatar.jpg');
    expect(actor.name).toBe('Test User');
    expect(actor.handle).toBe('@testuser@example.com');
    expect(actor.preferredUsername).toBe('testuser');

    // When the post has been reposted, the actor should be the reposter
    actor = mapPostToActivity({
      ...post,
      repostedBy: {
        id: 'https://example.com/users/456',
        handle: '@testuser2@example.com',
        avatarUrl: 'https://example.com/users/456/avatar.jpg',
        name: 'Test User 2',
        url: 'https://example.com/users/456',
        followedByMe: false,
      },
    }).actor;

    expect(actor.id).toBe('https://example.com/users/456');
    expect(actor.icon.url).toBe('https://example.com/users/456/avatar.jpg');
    expect(actor.name).toBe('Test User 2');
    expect(actor.handle).toBe('@testuser2@example.com');
    expect(actor.preferredUsername).toBe('testuser2');
  });

  test('it preserves the API-provided author handle', function () {
    const actor = mapPostToActivity({
      ...post,
      author: {
        ...post.author,
        handle: '@testuser@social.example',
        url: 'https://example.com/users/123',
      },
    }).actor;

    expect(actor.id).toBe('https://example.com/users/123');
    expect(actor.handle).toBe('@testuser@social.example');
    expect(actor.preferredUsername).toBe('testuser');
  });

  test('it sets the correct object type', function () {
    expect(mapPostToActivity(post).object.type).toBe('Article');

    expect(
      mapPostToActivity({
        ...post,
        type: PostType.Note,
      }).object.type,
    ).toBe('Note');

    expect(
      mapPostToActivity({
        ...post,
        type: PostType.Tombstone,
      }).object.type,
    ).toBe('Tombstone');
  });

  test('it sets the correct object', function () {
    const object = mapPostToActivity(post).object;

    expect(object.type).toBe('Article');
    expect(object.name).toBe('Test Post');
    expect(object.content).toBe('Test Content');
    expect(object.summary).toBe('Test Summary');
    expect(object.sensitive).toBe(false);
    expect(object.contentWarning).toBe(null);
    expect(object.url).toBe('https://example.com/posts/123');
    expect(object.attributedTo.id).toBe('https://example.com/users/123');
    expect(object.attributedTo.handle).toBe('@testuser@example.com');
    expect(object.published).toBe('2024-01-01T00:00:00Z');
    expect(object.preview.content).toBe('Test Excerpt');
    expect(object.id).toBe('123');
    expect(object.replyCount).toBe(3);
    expect(object.likeCount).toBe(2);
    expect(object.liked).toBe(true);
    expect(object.reposted).toBe(false);
    expect(object.repostCount).toBe(5);
    expect(object.authored).toBe(true);
  });

  test('it preserves object metadata', function () {
    const object = mapPostToActivity({
      ...post,
      metadata: {
        ghostAuthors: [
          {
            name: 'Ghost Author',
            profile_image: 'https://example.com/authors/ghost-author.jpg',
          },
        ],
      },
    }).object;

    expect(object.metadata).toEqual({
      ghostAuthors: [
        {
          name: 'Ghost Author',
          profile_image: 'https://example.com/authors/ghost-author.jpg',
        },
      ],
    });
  });

  test('it maps sensitive media fields', function () {
    const object = mapPostToActivity({
      ...post,
      sensitive: true,
      contentWarning: 'Sensitive topic',
    }).object;

    expect(object.sensitive).toBe(true);
    expect(object.contentWarning).toBe('Sensitive topic');
  });

  test('it treats an omitted inReplyTo as null', function () {
    expect(mapPostToActivity(post).object.inReplyTo).toBeNull();
    expect(mapPostToActivity({ ...post, inReplyTo: null }).object.inReplyTo).toBeNull();
    expect(mapPostToActivity({ ...post, inReplyTo: undefined }).object.inReplyTo).toBeNull();
  });

  test('it maps inReplyTo with a known parent author', function () {
    const object = mapPostToActivity({
      ...post,
      inReplyTo: {
        id: 'https://example.com/notes/parent',
        type: 0,
        author: {
          name: 'Parent Author',
          handle: '@parent@example.org',
          url: 'https://example.org/users/parent',
        },
      },
    }).object;

    expect(object.inReplyTo).toEqual({
      id: 'https://example.com/notes/parent',
      type: 0,
      author: {
        name: 'Parent Author',
        handle: '@parent@example.org',
        url: 'https://example.org/users/parent',
      },
    });
  });

  test('it maps inReplyTo with an unknown parent author', function () {
    const object = mapPostToActivity({
      ...post,
      inReplyTo: { id: 'https://example.com/notes/parent', type: 0, author: null },
    }).object;

    expect(object.inReplyTo).toEqual({
      id: 'https://example.com/notes/parent',
      type: 0,
      author: null,
    });
  });

  test('it nulls a malformed inReplyTo author and drops unusable context', function () {
    expect(
      mapPostToActivity({
        ...post,
        inReplyTo: {
          id: 'https://example.com/notes/parent',
          type: 0,
          // @ts-expect-error — malformed API payload
          author: { name: 'Bob', handle: 42, url: 'https://example.com/@bob' },
        },
      }).object.inReplyTo,
    ).toEqual({ id: 'https://example.com/notes/parent', type: 0, author: null });

    expect(
      mapPostToActivity({
        ...post,
        // @ts-expect-error — malformed API payload
        inReplyTo: { author: { name: 'Bob', handle: '@bob@example.com', url: '' } },
      }).object.inReplyTo,
    ).toBeNull();
  });

  test('it keeps an omitted quote undefined so backends without quote support can be detected', function () {
    expect(mapPostToActivity(post).object.quote).toBeUndefined();
    expect(mapPostToActivity({ ...post, quote: null }).object.quote).toBeNull();
  });

  test('it maps a quoted post', function () {
    const quote = {
      id: 'https://example.com/notes/quoted',
      type: 0 as const,
      title: '',
      excerpt: '',
      content: '<p>Quoted</p>',
      url: 'https://example.com/@bob/1',
      sensitive: false,
      contentWarning: null,
      featureImageUrl: null,
      publishedAt: '2026-01-01T00:00:00.000Z',
      attachments: [],
      author: {
        name: 'Bob',
        handle: '@bob@example.com',
        url: 'https://example.com/@bob',
        avatarUrl: null,
      },
    };

    expect(mapPostToActivity({ ...post, quote }).object.quote).toEqual(quote);
  });

  test('it drops a quote it cannot render', function () {
    expect(
      mapPostToActivity({
        ...post,
        // @ts-expect-error — malformed API payload
        quote: { id: 'https://example.com/notes/quoted', type: 0 },
      }).object.quote,
    ).toBeNull();
  });

  test('it maps object engagement properties', function () {
    const object = mapPostToActivity({
      ...post,
      replyCount: 0,
      likeCount: 0,
      likedByMe: false,
      repostedByMe: true,
      repostCount: 0,
      authoredByMe: false,
    }).object;

    expect(object.replyCount).toBe(0);
    expect(object.likeCount).toBe(0);
    expect(object.liked).toBe(false);
    expect(object.reposted).toBe(true);
    expect(object.repostCount).toBe(0);
    expect(object.authored).toBe(false);
  });

  test('it sets the correct attachments', function () {
    const object = mapPostToActivity(post).object;

    expect(object.attachment).toHaveLength(2);
    expect(object.attachment[0]).toEqual({
      type: 'Image',
      mediaType: 'image/jpeg',
      name: 'test.jpg',
      url: 'https://example.com/test.jpg',
    });
    expect(object.attachment[1]).toEqual({
      type: 'Image',
      mediaType: 'image/jpeg',
      name: 'test1.jpg',
      url: 'https://example.com/test1.jpg',
    });
  });

  test('it maps followedByMe property correctly', function () {
    // Test for regular posts (non-reposts)
    const activity = mapPostToActivity({
      ...post,
      author: {
        ...post.author,
        followedByMe: true,
      },
    });

    expect(activity.actor.followedByMe).toBe(true);
    expect(activity.actor.handle).toBe('@testuser@example.com');

    // Test for reposts
    const repostActivity = mapPostToActivity({
      ...post,
      repostedBy: {
        id: 'https://example.com/users/456',
        handle: '@testuser2@example.com',
        avatarUrl: 'https://example.com/users/456/avatar.jpg',
        name: 'Test User 2',
        url: 'https://example.com/users/456',
        followedByMe: true,
      },
    });

    expect(repostActivity.actor.followedByMe).toBe(true);
    expect(repostActivity.object.attributedTo.followedByMe).toBe(false); // Original author from post.author
  });

  test('it maps reposted property correctly', function () {
    // Test for regular posts
    const activity = mapPostToActivity({
      ...post,
      repostedByMe: true,
    });

    expect(activity.object.reposted).toBe(true);

    // Test for reposts
    const repostActivity = mapPostToActivity({
      ...post,
      repostedByMe: false,
      repostedBy: {
        id: 'https://example.com/users/456',
        handle: '@testuser2@example.com',
        avatarUrl: 'https://example.com/users/456/avatar.jpg',
        name: 'Test User 2',
        url: 'https://example.com/users/456',
        followedByMe: true,
      },
    });

    expect(repostActivity.object.reposted).toBe(false);
  });
});
