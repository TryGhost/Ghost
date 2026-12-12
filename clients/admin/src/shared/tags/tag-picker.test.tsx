import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TagPicker } from './tag-picker';

const tag = (id: string, name: string) => ({ id, name, slug: id, visibility: 'public' });
type MockTag = ReturnType<typeof tag>;

const browse = vi.hoisted(() => ({
  fetchNextPage: vi.fn(),
  prefixFetching: false,
  prefixPending: false,
  containsPending: false,
  containsTags: null as null | Array<{
    id: string;
    name: string;
    slug: string;
    visibility: string;
  }>,
}));

// A site where the first page of names containing "news" runs out before "News".
const CONTAINS_NEWS = [tag('ace', 'ACE Newspaper Awards'), tag('alder', 'Aldershot News')];
const PREFIX_NEWS = [tag('news', 'News'), tag('newsletter', 'Newsletter')];
const ALL_TAGS = [tag('news', 'News'), tag('sport', 'Sport')];

// Like the real hook, one answer keeps its identity from render to render.
const answers = new WeakMap<MockTag[], { tags: MockTag[] }>();
function answer(tags: MockTag[]) {
  let data = answers.get(tags);
  if (!data) {
    data = { tags };
    answers.set(tags, data);
  }
  return data;
}

vi.mock('@tryghost/admin-x-framework/api/tags', () => ({
  useBrowseTags: ({ searchParams }: { searchParams: { filter?: string } }) => {
    if (searchParams.filter === "tags.name:~'news'") {
      if (browse.containsPending) {
        return { data: undefined, isFetching: true };
      }
      return {
        data: answer(browse.containsTags ?? CONTAINS_NEWS),
        hasNextPage: true,
        fetchNextPage: browse.fetchNextPage,
      };
    }
    if (searchParams.filter === "tags.name:~^'news'") {
      if (browse.prefixPending) {
        return { data: undefined, isFetching: true };
      }
      return { data: answer(PREFIX_NEWS), isFetching: browse.prefixFetching };
    }
    return { data: answer(ALL_TAGS), isFetching: false };
  },
}));

const scrollIntoView = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView');

beforeEach(() => {
  browse.fetchNextPage.mockClear();
  browse.prefixFetching = false;
  browse.prefixPending = false;
  browse.containsPending = false;
  browse.containsTags = null;
  Object.defineProperty(Element.prototype, 'scrollIntoView', {
    configurable: true,
    value: vi.fn(),
  });
});

afterEach(() => {
  cleanup();
  if (scrollIntoView) {
    Object.defineProperty(Element.prototype, 'scrollIntoView', scrollIntoView);
  } else {
    Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
  }
});

function renderPicker() {
  const onAdd = vi.fn();
  const onRemove = vi.fn();
  const onSearchChange = vi.fn();
  const ui = () => (
    <>
      <TagPicker
        inputLabel="Tags"
        selected={[{ id: 'selected', name: 'Selected' }]}
        onAdd={onAdd}
        onRemove={onRemove}
        onSearchChange={onSearchChange}
      />
      <button type="button">Outside</button>
    </>
  );
  const { rerender } = render(ui());
  const input = screen.getByRole('combobox');
  fireEvent.click(input);
  return { input, onAdd, onRemove, onSearchChange, rerender: () => rerender(ui()) };
}

describe('TagPicker composition', () => {
  it.each([{ isComposing: true }, { isComposing: false, keyCode: 229 }])(
    'leaves composition keys to the input method: %j',
    (composition) => {
      const { input, onAdd, onRemove } = renderPicker();
      const active = input.getAttribute('aria-activedescendant');

      for (const key of ['Enter', 'ArrowDown', 'ArrowUp', 'Backspace', 'Escape']) {
        expect(fireEvent.keyDown(input, { key, ...composition })).toBe(true);
        expect(onAdd).not.toHaveBeenCalled();
        expect(onRemove).not.toHaveBeenCalled();
        expect(screen.getByRole('listbox')).toBeVisible();
        expect(input).toHaveAttribute('aria-activedescendant', active);
      }

      // A subsequent Enter is an ordinary selection once composition has ended.
      fireEvent.keyDown(input, { key: 'Enter' });
      expect(onAdd).toHaveBeenCalledWith({ id: 'news', name: 'News', slug: 'news' });
    },
  );

  it('does not create a typed tag when Enter confirms composition', async () => {
    const { input, onAdd } = renderPicker();
    fireEvent.compositionStart(input);
    fireEvent.change(input, { target: { value: '日本' } });
    await waitFor(() =>
      expect(screen.getByRole('option', { name: 'Create “日本”' })).toBeVisible(),
    );

    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });

    expect(onAdd).not.toHaveBeenCalled();
    expect(input).toHaveValue('日本');
  });
});

describe('TagPicker search', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const search = (input: HTMLElement, value: string) => {
    fireEvent.change(input, { target: { value } });
    // Past the search debounce.
    act(() => {
      vi.advanceTimersByTime(250);
    });
  };

  const optionNames = () => screen.queryAllByRole('option').map((option) => option.textContent);

  it('lists the exact name first even when the contains search has not reached it', () => {
    const { input } = renderPicker();
    search(input, 'news');

    expect(optionNames()).toEqual(['News', 'Newsletter', 'ACE Newspaper Awards', 'Aldershot News']);
  });

  it('pages the contains search without waiting for the prefix search', () => {
    browse.prefixFetching = true;
    const { input } = renderPicker();
    search(input, 'news');

    expect(browse.fetchNextPage).toHaveBeenCalled();
  });

  it('pages when the contains search lands after the prefix search with no new rows', () => {
    browse.containsPending = true;
    browse.containsTags = [tag('news', 'News'), tag('newsletter', 'Newsletter')];
    const { input, rerender } = renderPicker();
    search(input, 'news');

    browse.containsPending = false;
    rerender();

    expect(browse.fetchNextPage).toHaveBeenCalled();
  });

  it('keeps the last answered rows, narrowed, while the next term is read', () => {
    browse.containsPending = true;
    const { input } = renderPicker();
    search(input, 'news');

    expect(optionNames()).toEqual(['News']);
    expect(screen.queryByText('No tags found')).toBeNull();
  });

  it('holds the rows until the prefix search answers, so the exact name never lands under the highlight', () => {
    browse.prefixPending = true;
    const { input, onAdd, rerender } = renderPicker();
    search(input, 'news');

    // Still the rows answered before the term, not the contains page alone.
    expect(optionNames()).toEqual(['News']);

    browse.prefixPending = false;
    rerender();
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(onAdd).toHaveBeenCalledWith({ id: 'news', name: 'News', slug: 'news' });
  });
});

describe('TagPicker focus', () => {
  it('keeps a search while moving to a chip, then discards it on leaving the picker', () => {
    const { input, onSearchChange } = renderPicker();
    const chip = screen.getByRole('button', { name: 'Remove Selected' });
    fireEvent.change(input, { target: { value: 'Culture' } });
    fireEvent.blur(input, { relatedTarget: chip });
    expect(input).toHaveValue('Culture');
    expect(screen.getByRole('listbox')).toBeVisible();

    fireEvent.blur(chip, { relatedTarget: screen.getByRole('button', { name: 'Outside' }) });
    expect(input).toHaveValue('');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(onSearchChange).toHaveBeenLastCalledWith('');
  });
});
