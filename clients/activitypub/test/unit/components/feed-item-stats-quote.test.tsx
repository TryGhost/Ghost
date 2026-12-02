import FeedItemStats from '../../../src/components/feed/feed-item-stats';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ActorProperties } from '@tryghost/admin-x-framework/api/activitypub';
import type { ObjectWithReplyContext } from '../../../src/utils/reply-context';

const mocks = vi.hoisted(() => ({
  repost: vi.fn(),
  derepost: vi.fn(),
}));

vi.mock('@hooks/use-activity-pub-queries', () => ({
  useLikeMutationForUser: () => ({ mutate: vi.fn() }),
  useUnlikeMutationForUser: () => ({ mutate: vi.fn() }),
  useRepostMutationForUser: () => ({ mutate: mocks.repost }),
  useDerepostMutationForUser: () => ({ mutate: mocks.derepost }),
}));

vi.mock('@hooks/use-keyboard-shortcuts', () => ({
  useKeyboardShortcuts: () => ({}),
}));

vi.mock('@components/modals/new-note-modal', () => ({
  default: ({
    quoteOf,
  }: {
    quoteOf?: { object: ObjectWithReplyContext; actor: ActorProperties };
  }) => (
    <div data-testid="new-note-modal">
      {quoteOf ? `Quoting ${quoteOf.object.id} by ${quoteOf.actor.name}` : 'Note'}
    </div>
  ),
}));

const alice = {
  id: 'https://fake.host/users/alice',
  name: 'Alice',
  preferredUsername: 'alice',
  handle: '@alice@fake.host',
} as ActorProperties;

function makeObject(overrides: Partial<ObjectWithReplyContext> = {}): ObjectWithReplyContext {
  return {
    '@context': '',
    id: 'https://fake.host/notes/1',
    type: 'Note',
    name: '',
    content: '<p>Hello</p>',
    summary: null,
    attributedTo: alice,
    replyCount: 0,
    likeCount: 0,
    repostCount: 0,
    reposted: false,
    authored: false,
    ...overrides,
  };
}

function renderStats(object: ObjectWithReplyContext) {
  return render(
    <FeedItemStats
      actor={alice}
      commentCount={0}
      layout="feed"
      likeCount={0}
      object={object}
      repostCount={0}
      onLikeClick={() => {}}
    />,
  );
}

describe('FeedItemStats quote', () => {
  beforeEach(() => {
    mocks.repost.mockClear();
    mocks.derepost.mockClear();
  });
  afterEach(cleanup);

  describe('when the backend supports quotes', () => {
    it('opens a menu with Repost and Quote instead of reposting right away', () => {
      renderStats(makeObject({ quote: null }));

      fireEvent.click(screen.getByTestId('repost-button'));

      expect(mocks.repost).not.toHaveBeenCalled();
      expect(screen.getByTestId('repost-menu-item').textContent).toContain('Repost');
      expect(screen.getByTestId('quote-menu-item').textContent).toContain('Quote');
    });

    it('reposts from the menu', () => {
      renderStats(makeObject({ quote: null }));

      fireEvent.click(screen.getByTestId('repost-button'));
      fireEvent.click(screen.getByTestId('repost-menu-item'));

      expect(mocks.repost).toHaveBeenCalledTimes(1);
      expect(mocks.repost.mock.calls[0][0]).toBe('https://fake.host/notes/1');
    });

    it('offers Undo repost in the menu for a reposted post', () => {
      renderStats(makeObject({ quote: null, reposted: true }));

      fireEvent.click(screen.getByTestId('repost-button'));
      expect(screen.getByTestId('repost-menu-item').textContent).toContain('Undo repost');

      fireEvent.click(screen.getByTestId('repost-menu-item'));

      expect(mocks.derepost).toHaveBeenCalledWith('https://fake.host/notes/1');
      expect(mocks.repost).not.toHaveBeenCalled();
    });

    it('opens the quote composer for the post from the Quote item', () => {
      renderStats(makeObject({ quote: null }));

      expect(screen.queryByTestId('new-note-modal')).toBeNull();

      fireEvent.click(screen.getByTestId('repost-button'));
      fireEvent.click(screen.getByTestId('quote-menu-item'));

      expect(screen.getByTestId('new-note-modal').textContent).toBe(
        'Quoting https://fake.host/notes/1 by Alice',
      );
      expect(mocks.repost).not.toHaveBeenCalled();
    });

    it('can quote a post that itself quotes another post', () => {
      renderStats(
        makeObject({
          quote: {
            id: 'https://other.example/notes/quoted',
            type: 0,
            title: null,
            excerpt: null,
            content: null,
            url: null,
            sensitive: false,
            contentWarning: null,
            featureImageUrl: null,
            publishedAt: null,
            attachments: [],
            author: { name: 'Bob', handle: '@bob@other.example', url: '', avatarUrl: null },
          },
        }),
      );

      fireEvent.click(screen.getByTestId('repost-button'));

      expect(screen.getByTestId('quote-menu-item')).toBeTruthy();
    });

    it('can quote articles', () => {
      renderStats(makeObject({ quote: null, type: 'Article' }));

      fireEvent.click(screen.getByTestId('repost-button'));

      expect(screen.getByTestId('quote-menu-item')).toBeTruthy();
    });

    it('does not offer Quote for tombstones', () => {
      renderStats(makeObject({ quote: null, type: 'Tombstone' }));

      fireEvent.click(screen.getByTestId('repost-button'));

      expect(screen.queryByTestId('quote-menu-item')).toBeNull();
      expect(mocks.repost).toHaveBeenCalledTimes(1);
    });
  });

  describe('when the backend does not support quotes', () => {
    it('reposts in one click without a menu', () => {
      renderStats(makeObject());

      fireEvent.click(screen.getByTestId('repost-button'));

      expect(mocks.repost).toHaveBeenCalledTimes(1);
      expect(mocks.repost.mock.calls[0][0]).toBe('https://fake.host/notes/1');
      expect(screen.queryByTestId('quote-menu-item')).toBeNull();
      expect(screen.queryByTestId('repost-menu-item')).toBeNull();
    });

    it('undoes a repost in one click', () => {
      renderStats(makeObject({ reposted: true }));

      fireEvent.click(screen.getByTestId('repost-button'));

      expect(mocks.derepost).toHaveBeenCalledWith('https://fake.host/notes/1');
      expect(screen.queryByTestId('quote-menu-item')).toBeNull();
    });
  });
});
