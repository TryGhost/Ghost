import NewNoteModal from '../../../src/components/modals/new-note-modal';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ActorProperties } from '@tryghost/admin-x-framework/api/activitypub';
import type { ObjectWithReplyContext } from '../../../src/utils/reply-context';

const mocks = vi.hoisted(() => ({
  quote: vi.fn(),
  note: vi.fn(),
  reply: vi.fn(),
  navigate: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock('@hooks/use-activity-pub-queries', () => ({
  uploadFile: vi.fn(),
  useAccountForUser: () => ({ data: { name: 'Me' }, isLoading: false }),
  useUserDataForUser: () => ({ data: { id: 'https://fake.host/users/index', name: 'Me' } }),
  useNoteMutationForUser: () => ({ mutateAsync: mocks.note }),
  useReplyMutationForUser: () => ({ mutateAsync: mocks.reply }),
  useQuoteMutationForUser: () => ({ mutateAsync: mocks.quote }),
}));

vi.mock('@src/hooks/use-navigate-with-base-path', () => ({
  useNavigateWithBasePath: () => mocks.navigate,
}));

vi.mock('sonner', () => ({
  toast: { success: mocks.toastSuccess, error: mocks.toastError },
}));

vi.mock('@components/feed/feed-item', () => ({ default: () => null }));
vi.mock('../../../src/components/global/ap-avatar', () => ({ default: () => null }));

const bob = {
  id: 'https://other.example/users/bob',
  name: 'Bob',
  preferredUsername: 'bob',
  handle: '@bob@other.example',
  url: 'https://other.example/@bob',
  icon: { url: 'https://other.example/bob.png' },
} as ActorProperties;

const target: ObjectWithReplyContext = {
  '@context': '',
  id: 'https://other.example/notes/1',
  type: 'Note',
  name: '',
  content: '<p>The original post</p>',
  summary: null,
  url: 'https://other.example/@bob/1',
  attributedTo: bob,
  replyCount: 0,
  likeCount: 0,
  repostCount: 0,
  authored: false,
  quote: null,
};

function renderComposer(onOpenChange = vi.fn()) {
  render(
    <NewNoteModal
      open={true}
      quoteOf={{ object: target, actor: bob }}
      onOpenChange={onOpenChange}
    />,
  );
  return onOpenChange;
}

describe('NewNoteModal quote', () => {
  beforeEach(() => {
    mocks.quote.mockReset();
    mocks.note.mockReset();
    mocks.reply.mockReset();
    mocks.navigate.mockReset();
    mocks.toastSuccess.mockReset();
    mocks.toastError.mockReset();
  });
  afterEach(cleanup);

  it('shows the quoted post below the editor without linking to it', () => {
    renderComposer();

    const card = screen.getByTestId('quote-card');
    expect(card.textContent).toContain('Bob');
    expect(card.textContent).toContain('@bob@other.example');
    expect(screen.getByTestId('quote-card-content').textContent).toBe('The original post');
    expect(card.getAttribute('role')).toBeNull();

    fireEvent.click(card);
    expect(mocks.navigate).not.toHaveBeenCalled();

    const textarea = screen.getByTestId('note-textarea');
    expect(textarea.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('keeps the post button disabled until there is a comment', () => {
    renderComposer();

    expect((screen.getByTestId('post-button') as HTMLButtonElement).disabled).toBe(true);

    fireEvent.change(screen.getByTestId('note-textarea'), { target: { value: 'Look at this' } });

    expect((screen.getByTestId('post-button') as HTMLButtonElement).disabled).toBe(false);
  });

  it('submits the id of the quoted post and the content, then closes with a toast', async () => {
    mocks.quote.mockResolvedValue({});
    const onOpenChange = renderComposer();

    fireEvent.change(screen.getByTestId('note-textarea'), {
      target: { value: '  Look at this  ' },
    });
    fireEvent.click(screen.getByTestId('post-button'));

    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith('Quote posted'));

    expect(mocks.quote).toHaveBeenCalledTimes(1);
    expect(mocks.quote.mock.calls[0][0]).toMatchObject({
      id: 'https://other.example/notes/1',
      content: 'Look at this',
      imageUrl: undefined,
      altText: undefined,
      preview: {
        id: 'https://other.example/notes/1',
        content: '<p>The original post</p>',
        author: { name: 'Bob', handle: '@bob@other.example' },
      },
    });
    expect(mocks.note).not.toHaveBeenCalled();
    expect(mocks.reply).not.toHaveBeenCalled();
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(mocks.navigate).not.toHaveBeenCalled();
  });

  it('stays open and shows no success toast when the quote fails', async () => {
    mocks.quote.mockRejectedValue({ statusCode: 403, message: 'Forbidden' });
    const onOpenChange = renderComposer();

    fireEvent.change(screen.getByTestId('note-textarea'), { target: { value: 'Look at this' } });
    fireEvent.click(screen.getByTestId('post-button'));

    await waitFor(() => expect(mocks.quote).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect((screen.getByTestId('post-button') as HTMLButtonElement).disabled).toBe(false),
    );

    expect(mocks.toastSuccess).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalled();
  });
});
