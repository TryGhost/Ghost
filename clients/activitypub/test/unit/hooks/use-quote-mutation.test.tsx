import React from 'react';
import { ActivityPubAPI, type Post } from '../../../src/api/activitypub';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { useQuoteMutationForUser } from '../../../src/hooks/use-activity-pub-queries';
import type { ActorProperties } from '@tryghost/admin-x-framework/api/activitypub';

const mocks = vi.hoisted(() => ({
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock('sonner', () => ({
  toast: { success: mocks.toastSuccess, error: mocks.toastError },
}));

const me = {
  id: 'https://fake.host/users/index',
  url: 'https://fake.host/users/index',
  name: 'Me',
  preferredUsername: 'index',
  icon: { url: '' },
} as ActorProperties;

const quotedId = 'https://other.example/notes/quoted';

const returnedPost = {
  id: 'https://fake.host/notes/new',
  type: 0,
  title: '',
  excerpt: '',
  summary: null,
  content: '<p>Look at this</p>',
  url: 'https://fake.host/notes/new',
  featureImageUrl: null,
  publishedAt: '2026-01-02T00:00:00.000Z',
  likeCount: 0,
  likedByMe: false,
  replyCount: 0,
  readingTimeMinutes: 1,
  attachments: [],
  author: {
    id: 'https://fake.host/users/index',
    handle: '@index@fake.host',
    name: 'Me',
    url: 'https://fake.host/users/index',
    avatarUrl: '',
  },
  authoredByMe: true,
  repostCount: 0,
  repostedByMe: false,
  repostedBy: null,
  quote: {
    id: quotedId,
    type: 0,
    title: null,
    excerpt: null,
    content: '<p>The original post</p>',
    url: null,
    sensitive: false,
    contentWarning: null,
    featureImageUrl: null,
    publishedAt: null,
    attachments: [],
    author: { name: 'Bob', handle: '@bob@other.example', url: '', avatarUrl: null },
  },
} as unknown as Post;

const existingActivity = {
  id: 'https://fake.host/notes/existing',
  type: 'Create',
  actor: me,
  object: { id: 'https://fake.host/notes/existing', type: 'Note' },
};

function seedFeeds(queryClient: QueryClient) {
  queryClient.setQueryData(['feed'], {
    pages: [{ posts: [existingActivity], next: null }],
    pageParams: [undefined],
  });
  queryClient.setQueryData(['profile_posts', 'index'], {
    pages: [{ posts: [existingActivity], next: null }],
    pageParams: [undefined],
  });
}

function firstPostIds(queryClient: QueryClient, key: string[]) {
  const data = queryClient.getQueryData<{ pages: { posts: { id: string }[] }[] }>(key);
  return data?.pages[0].posts.map((post) => post.id);
}

describe('useQuoteMutationForUser', () => {
  let queryClient: QueryClient;

  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );

  beforeEach(() => {
    queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    seedFeeds(queryClient);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ site: { url: 'https://fake.host' } }))),
    );
    mocks.toastSuccess.mockReset();
    mocks.toastError.mockReset();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('calls the API with the quoted id, content and image', async () => {
    const quote = vi.spyOn(ActivityPubAPI.prototype, 'quote').mockResolvedValue(returnedPost);
    const { result } = renderHook(() => useQuoteMutationForUser('index', me), { wrapper });

    await act(async () => {
      await result.current.mutateAsync({
        id: quotedId,
        content: 'Look at this',
        imageUrl: 'https://fake.host/image.png',
        altText: 'Alt',
      });
    });

    expect(quote).toHaveBeenCalledWith(quotedId, 'Look at this', {
      url: 'https://fake.host/image.png',
      altText: 'Alt',
    });
  });

  it('puts the returned post at the top of the notes feed and profile posts', async () => {
    vi.spyOn(ActivityPubAPI.prototype, 'quote').mockResolvedValue(returnedPost);
    const { result } = renderHook(() => useQuoteMutationForUser('index', me), { wrapper });

    await act(async () => {
      await result.current.mutateAsync({ id: quotedId, content: 'Look at this' });
    });

    for (const key of [['feed'], ['profile_posts', 'index']]) {
      expect(firstPostIds(queryClient, key)).toEqual([
        'https://fake.host/notes/new',
        'https://fake.host/notes/existing',
      ]);
    }

    const feed = queryClient.getQueryData<{
      pages: { posts: { object: { quote: { id: string } } }[] }[];
    }>(['feed']);
    expect(feed?.pages[0].posts[0].object.quote.id).toBe(quotedId);
  });

  it('shows the quoted post on the pending item before the API responds', async () => {
    const { promise: apiResponse, resolve } = Promise.withResolvers<Post>();
    vi.spyOn(ActivityPubAPI.prototype, 'quote').mockReturnValue(apiResponse);
    const { result } = renderHook(() => useQuoteMutationForUser('index', me), { wrapper });

    let pending: Promise<unknown> = Promise.resolve();
    act(() => {
      pending = result.current.mutateAsync({
        id: quotedId,
        content: 'Look at this',
        preview: returnedPost.quote!,
      });
    });

    await vi.waitFor(() => {
      const feed = queryClient.getQueryData<{
        pages: { posts: { id: string; object: { quote?: { id: string } } }[] }[];
      }>(['feed']);
      expect(feed?.pages[0].posts[0].id.startsWith('pending-')).toBe(true);
      expect(feed?.pages[0].posts[0].object.quote?.id).toBe(quotedId);
    });

    await act(async () => {
      resolve(returnedPost);
      await pending;
    });
  });

  it('shows "This post can\'t be quoted" on 403 and rolls back the pending item', async () => {
    vi.spyOn(ActivityPubAPI.prototype, 'quote').mockRejectedValue({
      statusCode: 403,
      message: 'Quoting not allowed',
    });
    const { result } = renderHook(() => useQuoteMutationForUser('index', me), { wrapper });

    await act(async () => {
      await result.current
        .mutateAsync({ id: quotedId, content: 'Look at this' })
        .catch(() => undefined);
    });

    expect(mocks.toastError).toHaveBeenCalledTimes(1);
    expect(mocks.toastError).toHaveBeenCalledWith("This post can't be quoted");
    expect(firstPostIds(queryClient, ['feed'])).toEqual(['https://fake.host/notes/existing']);
    expect(firstPostIds(queryClient, ['profile_posts', 'index'])).toEqual([
      'https://fake.host/notes/existing',
    ]);
  });

  it('says the post is gone on 404 and rolls back the pending item', async () => {
    vi.spyOn(ActivityPubAPI.prototype, 'quote').mockRejectedValue({
      statusCode: 404,
      message: 'Post to quote not found',
    });
    const { result } = renderHook(() => useQuoteMutationForUser('index', me), { wrapper });

    await act(async () => {
      await result.current
        .mutateAsync({ id: quotedId, content: 'Look at this' })
        .catch(() => undefined);
    });

    expect(mocks.toastError).toHaveBeenCalledTimes(1);
    expect(mocks.toastError).toHaveBeenCalledWith('This post is no longer available');
    expect(firstPostIds(queryClient, ['feed'])).toEqual(['https://fake.host/notes/existing']);
  });

  it('uses the generic error toast for other failures', async () => {
    vi.spyOn(ActivityPubAPI.prototype, 'quote').mockRejectedValue({
      statusCode: 500,
      message: 'Boom',
    });
    const { result } = renderHook(() => useQuoteMutationForUser('index', me), { wrapper });

    await act(async () => {
      await result.current
        .mutateAsync({ id: quotedId, content: 'Look at this' })
        .catch(() => undefined);
    });

    expect(mocks.toastError).toHaveBeenCalledWith('An error occurred while posting your quote.');
  });
});
