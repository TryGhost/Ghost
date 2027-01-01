import React from 'react';
import { ActivityPubAPI, isApiError } from '../api/activitypub';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  useClaimBlueskyDomainHandleMutationForUser,
  useConfirmBlueskyHandleMutationForUser,
  useDeleteMutationForUser,
  useReplyChainForUser,
} from './use-activity-pub-queries';

globalThis.fetch = vi.fn().mockResolvedValue({
  json: vi.fn().mockResolvedValue({
    site: { url: 'https://test.com' },
  }),
});

vi.mock('../api/activitypub', () => ({
  ActivityPubAPI: vi.fn(),
  isApiError: vi.fn(),
}));

const createQueryClient = () => {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
      mutations: {
        retry: false,
      },
    },
  });
};

const createWrapper = (queryClient = createQueryClient()) => {
  return function TestWrapper({ children }: { children: React.ReactNode }) {
    return React.createElement(QueryClientProvider, { client: queryClient }, children);
  };
};

let mockApi: {
  claimBlueskyDomainHandle: ReturnType<typeof vi.fn>;
  confirmBlueskyHandle: ReturnType<typeof vi.fn>;
  delete: ReturnType<typeof vi.fn>;
  getReplies: ReturnType<typeof vi.fn>;
  getPost: ReturnType<typeof vi.fn>;
};

beforeEach(() => {
  vi.clearAllMocks();

  (globalThis.fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
    json: vi.fn().mockResolvedValue({
      site: { url: 'https://test.com' },
    }),
  });

  mockApi = {
    claimBlueskyDomainHandle: vi.fn(),
    confirmBlueskyHandle: vi.fn(),
    delete: vi.fn(),
    getReplies: vi.fn(),
    getPost: vi.fn(),
  };

  (ActivityPubAPI as ReturnType<typeof vi.fn>).mockImplementation(function () {
    return mockApi;
  });
  (isApiError as unknown as ReturnType<typeof vi.fn>).mockReturnValue(true);
});

describe('useReplyChainForUser', () => {
  it('should retry with getPost when getReplies returns 404', async () => {
    const mockReplyChain = {
      ancestors: { chain: [], hasMore: false },
      focus: { id: 'post-1', content: 'Test' },
      descendants: { chain: [], hasMore: false },
      next: null,
    };

    const apiError = { message: 'Not found', statusCode: 404 };

    mockApi.getReplies.mockRejectedValueOnce(apiError).mockResolvedValueOnce(mockReplyChain);
    mockApi.getPost.mockResolvedValue({ id: 'post-1' });

    const { result } = renderHook(() => useReplyChainForUser('test-handle', 'post-1'), {
      wrapper: createWrapper(),
    });

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    await waitFor(() => {
      expect(result.current.data).toEqual(mockReplyChain);
    });

    expect(mockApi.getReplies).toHaveBeenCalledTimes(2);
    expect(mockApi.getPost).toHaveBeenCalledTimes(1);
    expect(mockApi.getPost).toHaveBeenCalledWith('post-1');
  });

  it('caches the reader format separately', async () => {
    const queryClient = createQueryClient();
    const wrapper = createWrapper(queryClient);
    const replyChain = { ancestors: { chain: [], hasMore: false }, children: [], next: null };
    const inlineChain = { ...replyChain, post: { id: 'post-1', content: 'inline' } };
    const readerChain = { ...replyChain, post: { id: 'post-1', content: 'reader' } };

    mockApi.getReplies.mockImplementation(async (_id: string, _next?: string, format?: string) =>
      format === 'reader' ? readerChain : inlineChain,
    );

    const inline = renderHook(() => useReplyChainForUser('index', 'post-1'), { wrapper });
    await waitFor(() => expect(inline.result.current.data).toEqual(inlineChain));

    const reader = renderHook(() => useReplyChainForUser('index', 'post-1', 'reader'), {
      wrapper,
    });
    await waitFor(() => expect(reader.result.current.data).toEqual(readerChain));

    expect(mockApi.getReplies).toHaveBeenCalledWith('post-1', undefined, undefined);
    expect(mockApi.getReplies).toHaveBeenCalledWith('post-1', undefined, 'reader');
    expect(inline.result.current.data).toEqual(inlineChain);
  });
});

describe('useDeleteMutationForUser', () => {
  it('restores each profile posts cache when deletion fails', async () => {
    const queryClient = createQueryClient();
    const firstQueryKey = ['profile_posts', 'first'];
    const secondQueryKey = ['profile_posts', 'second'];
    const firstData = { pages: [{ posts: [{ id: 'deleted', object: { id: 'deleted' } }] }] };
    const secondData = { pages: [{ posts: [{ id: 'other', object: { id: 'other' } }] }] };

    queryClient.setQueryData(firstQueryKey, firstData);
    queryClient.setQueryData(secondQueryKey, secondData);
    mockApi.delete.mockRejectedValue(new Error('Delete failed'));

    const { result } = renderHook(() => useDeleteMutationForUser('index'), {
      wrapper: createWrapper(queryClient),
    });

    await act(async () => {
      await expect(result.current.mutateAsync({ id: 'deleted' })).rejects.toThrow('Delete failed');
    });

    expect(queryClient.getQueryData(firstQueryKey)).toEqual(firstData);
    expect(queryClient.getQueryData(secondQueryKey)).toEqual(secondData);
  });

  it('keeps a post removed by an overlapping delete out of the hashtag feeds when another delete fails', async () => {
    const queryClient = createQueryClient();
    const hashtagFeedKey = ['hashtag_feed', 'ghost'];
    const makePost = (id: string) => ({ id, object: { id } });

    queryClient.setQueryData(hashtagFeedKey, {
      pages: [{ posts: [makePost('failing'), makePost('succeeding'), makePost('other')] }],
    });

    const failing = Promise.withResolvers<void>();
    const succeeding = Promise.withResolvers<void>();
    mockApi.delete.mockImplementation((id: string) => {
      return id === 'failing' ? failing.promise : succeeding.promise;
    });

    const { result } = renderHook(() => useDeleteMutationForUser('index'), {
      wrapper: createWrapper(queryClient),
    });

    let failingDelete!: Promise<unknown>;
    let succeedingDelete!: Promise<unknown>;

    await act(async () => {
      failingDelete = result.current.mutateAsync({ id: 'failing' }).catch((error) => error);
      succeedingDelete = result.current.mutateAsync({ id: 'succeeding' });
    });

    await waitFor(() => {
      expect(mockApi.delete).toHaveBeenCalledTimes(2);
    });

    await act(async () => {
      succeeding.resolve();
      await succeedingDelete;
      failing.reject(new Error('Delete failed'));
      await failingDelete;
    });

    const posts = queryClient
      .getQueryData<{ pages: { posts: { id: string }[] }[] }>(hashtagFeedKey)
      ?.pages.flatMap((page) => page.posts.map((post) => post.id));

    expect(posts).not.toContain('succeeding');
    expect(queryClient.getQueryState(hashtagFeedKey)?.isInvalidated).toBe(true);
  });
});

describe.each([
  [
    'useConfirmBlueskyHandleMutationForUser',
    useConfirmBlueskyHandleMutationForUser,
    'confirmBlueskyHandle',
  ],
  [
    'useClaimBlueskyDomainHandleMutationForUser',
    useClaimBlueskyDomainHandleMutationForUser,
    'claimBlueskyDomainHandle',
  ],
] as const)('%s', (_name, useMutationForUser, apiMethod) => {
  const accountQueryKey = ['account', 'index'];
  const details = { handle: 'site.com', domainHandle: null };

  async function respondWithDetails(queryClient: QueryClient) {
    mockApi[apiMethod].mockResolvedValue(details);

    const { result } = renderHook(() => useMutationForUser('index'), {
      wrapper: createWrapper(queryClient),
    });

    await act(async () => {
      await result.current.mutateAsync();
    });
  }

  it('stores the confirmed handle while Bluesky sharing is enabled', async () => {
    const queryClient = createQueryClient();

    queryClient.setQueryData(accountQueryKey, {
      blueskyEnabled: true,
      blueskyHandleConfirmed: false,
      blueskyHandle: null,
    });

    await respondWithDetails(queryClient);

    expect(queryClient.getQueryData(accountQueryKey)).toEqual({
      blueskyEnabled: true,
      blueskyHandleConfirmed: true,
      blueskyHandle: 'site.com',
      blueskyDomainHandle: null,
    });
  });

  it('leaves Bluesky sharing disabled when the response arrives after disabling it', async () => {
    const queryClient = createQueryClient();
    const disabled = {
      blueskyEnabled: false,
      blueskyHandleConfirmed: false,
      blueskyHandle: null,
    };

    queryClient.setQueryData(accountQueryKey, disabled);

    await respondWithDetails(queryClient);

    expect(queryClient.getQueryData(accountQueryKey)).toEqual(disabled);
  });
});
