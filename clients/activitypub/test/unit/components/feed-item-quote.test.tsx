import FeedItem from '../../../src/components/feed/feed-item';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ActorProperties } from '@tryghost/admin-x-framework/api/activitypub';
import { PostType, type Quote } from '../../../src/api/activitypub';
import type { ObjectWithReplyContext } from '../../../src/utils/reply-context';

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
}));

const mutation = { mutate: vi.fn() };

vi.mock('@hooks/use-activity-pub-queries', () => ({
  useDeleteMutationForUser: () => mutation,
  useFollowMutationForUser: () => mutation,
  useUnfollowMutationForUser: () => mutation,
  usePreferencesForUser: () => ({ data: undefined }),
}));

vi.mock('@src/hooks/use-navigate-with-base-path', () => ({
  useNavigateWithBasePath: () => mocks.navigate,
}));

vi.mock('@src/hooks/use-sensitive-media-disclosure', () => ({
  useSensitiveMediaDisclosure: () => ({
    contentWarning: null,
    shouldHideContentWarning: false,
    shouldHideSensitiveMedia: false,
    canHideSensitiveMedia: false,
    isContentWarningRevealed: true,
    showContentWarningOverlay: false,
    contentWarningMinHeight: undefined,
    contentWarningWrapperRef: { current: null },
    revealSensitiveMedia: vi.fn(),
    hideSensitiveMedia: vi.fn(),
    revealContentWarning: vi.fn(),
  }),
}));

vi.mock('../../../src/components/feed/feed-item-menu', () => ({ default: () => null }));
vi.mock('../../../src/components/feed/feed-item-stats', () => ({ default: () => null }));
vi.mock('../../../src/components/global/ap-avatar', () => ({ default: () => null }));
vi.mock('../../../src/components/global/image-lightbox', () => ({
  default: () => null,
  useLightboxImages: () => ({
    lightboxState: { images: [], currentIndex: 0, isOpen: false },
    openLightbox: vi.fn(),
    closeLightbox: vi.fn(),
    navigateToIndex: vi.fn(),
  }),
}));
vi.mock('../../../src/components/global/profile-preview-hover-card', () => ({
  default: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

const alice = {
  id: 'https://fake.host/users/alice',
  name: 'Alice',
  preferredUsername: 'alice',
  handle: '@alice@fake.host',
} as ActorProperties;

const quote: Quote = {
  id: 'https://other.example/notes/quoted',
  type: PostType.Note,
  title: '',
  excerpt: '',
  content: '<p>The original post</p>',
  url: 'https://other.example/@bob/1',
  sensitive: false,
  contentWarning: null,
  featureImageUrl: null,
  publishedAt: '2026-01-01T00:00:00.000Z',
  attachments: [],
  author: {
    name: 'Bob',
    handle: '@bob@other.example',
    url: 'https://other.example/@bob',
    avatarUrl: null,
  },
};

const quotingContent =
  '<p>Look at this</p><p class="quote-inline">RE: <a href="https://other.example/@bob/1">https://other.example/@bob/1</a></p>';

function makeObject(quoted: Quote | null): ObjectWithReplyContext {
  return {
    '@context': '',
    id: 'https://fake.host/notes/1',
    type: 'Note',
    name: '',
    content: quotingContent,
    summary: null,
    attributedTo: alice,
    replyCount: 0,
    likeCount: 0,
    repostCount: 0,
    authored: false,
    quote: quoted,
  };
}

describe('FeedItem quote', () => {
  beforeEach(() => {
    mocks.navigate.mockClear();
  });
  afterEach(cleanup);

  it.each(['feed', 'modal', 'reply'])(
    'shows the quoted post instead of the inline fallback in the %s layout',
    (layout) => {
      render(<FeedItem actor={alice} layout={layout} object={makeObject(quote)} type="Create" />);

      const card = screen.getByTestId('quote-card');
      expect(card.textContent).toContain('Bob');
      expect(card.textContent).toContain('@bob@other.example');
      expect(screen.getByTestId('quote-card-content').textContent).toBe('The original post');
      expect(screen.getByText('Look at this')).toBeTruthy();
      expect(screen.queryByText(/RE:/)).toBeNull();
    },
  );

  it('keeps the inline fallback when there is no quote', () => {
    render(<FeedItem actor={alice} layout="feed" object={makeObject(null)} type="Create" />);

    expect(screen.queryByTestId('quote-card')).toBeNull();
    expect(screen.getByText(/RE:/)).toBeTruthy();
  });

  it('opens the quoted post without opening the quoting post', () => {
    const onClick = vi.fn();
    render(
      <FeedItem
        actor={alice}
        layout="feed"
        object={makeObject(quote)}
        type="Create"
        onClick={onClick}
      />,
    );

    fireEvent.click(screen.getByTestId('quote-card'));

    expect(mocks.navigate).toHaveBeenCalledWith(
      `/notes/${encodeURIComponent('https://other.example/notes/quoted')}`,
    );
    expect(onClick).not.toHaveBeenCalled();
  });

  it('opens the quoted post on Enter, but not when Enter comes from a link inside it', () => {
    render(
      <FeedItem
        actor={alice}
        layout="feed"
        object={makeObject({
          ...quote,
          content: '<p>See <a href="https://example.com/">this</a></p>',
        })}
        type="Create"
      />,
    );

    fireEvent.keyDown(screen.getByRole('link', { name: 'this' }), { key: 'Enter' });
    expect(mocks.navigate).not.toHaveBeenCalled();

    fireEvent.keyDown(screen.getByTestId('quote-card'), { key: 'Enter' });
    expect(mocks.navigate).toHaveBeenCalledWith(
      `/notes/${encodeURIComponent('https://other.example/notes/quoted')}`,
    );
  });

  it('opens quoted articles in the reader', () => {
    render(
      <FeedItem
        actor={alice}
        layout="feed"
        object={makeObject({ ...quote, type: PostType.Article, title: 'An article' })}
        type="Create"
      />,
    );

    const card = screen.getByTestId('quote-card');
    expect(card.textContent).toContain('An article');
    fireEvent.click(card);

    expect(mocks.navigate).toHaveBeenCalledWith(
      `/reader/${encodeURIComponent('https://other.example/notes/quoted')}`,
    );
  });

  it('shows the content warning instead of a sensitive quoted post', () => {
    render(
      <FeedItem
        actor={alice}
        layout="feed"
        object={makeObject({ ...quote, sensitive: true, contentWarning: 'Spoilers' })}
        type="Create"
      />,
    );

    expect(screen.getByTestId('quote-card-content-warning').textContent).toBe('Spoilers');
    expect(screen.queryByTestId('quote-card-content')).toBeNull();
  });
});
