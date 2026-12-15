import Note from '../../../src/views/feed/note';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  replyChain: {} as Record<string, unknown>,
}));

vi.mock('@hooks/use-reply-chain-data', () => ({
  useReplyChainData: () => mocks.replyChain,
}));

vi.mock('@src/hooks/use-navigate-with-base-path', () => ({
  useNavigateWithBasePath: () => mocks.navigate,
}));

vi.mock('@tryghost/admin-x-framework', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tryghost/admin-x-framework')>()),
  useParams: () => ({ postId: encodeURIComponent('https://example.com/post/1') }),
  useNavigationStack: () => ({ canGoBack: false }),
}));

vi.mock('@src/components/layout/layout', () => ({
  default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

vi.mock('@components/global/profile-preview-hover-card', () => ({
  default: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock('@src/components/global/ap-avatar', () => ({ default: () => null }));
vi.mock('@src/components/global/ap-reply-box', () => ({ default: () => null }));

vi.mock('@components/feed/feed-item', () => ({
  default: ({ object }: { object: { content: string } }) => <div>{object.content}</div>,
}));

function replyChainFor(type: 'Article' | 'Note') {
  return {
    threadParents: [],
    post: {
      id: 'https://example.com/activity/1',
      type: 'Create',
      actor: { id: 'https://example.com/user', preferredUsername: 'user', name: 'User' },
      object: {
        id: 'https://example.com/post/1',
        type,
        content: 'Post content',
        replyCount: 0,
        authored: false,
      },
    },
    processedReplies: [],
    isLoading: false,
    loadMoreChildren: vi.fn(),
    loadMoreChildReplies: vi.fn(),
    hasMoreChildren: false,
    hasMoreChildReplies: new Map(),
  };
}

afterEach(cleanup);
beforeEach(() => {
  mocks.navigate.mockReset();
});

describe('Note', () => {
  it('redirects articles to the reader without rendering their content', () => {
    mocks.replyChain = replyChainFor('Article');

    render(<Note />);

    expect(mocks.navigate).toHaveBeenCalledWith(
      `/reader/${encodeURIComponent('https://example.com/post/1')}`,
      { replace: true },
    );
    expect(screen.queryByText('Post content')).toBeNull();
  });

  it('renders notes', () => {
    mocks.replyChain = replyChainFor('Note');

    render(<Note />);

    expect(mocks.navigate).not.toHaveBeenCalled();
    expect(screen.getByText('Post content')).toBeTruthy();
  });
});
